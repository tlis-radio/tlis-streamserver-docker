#!/usr/bin/liquidsoap
# TLIS station: liquidsoap only plays; the curator (scheduler web app) decides what.
# On air, highest first: outside broadcast (/extra.mp3) > studio (/studio.mp3) > curator > offline sound.

# icecast server parameters for final audio output
icecast_hostname = "icecast"
icecast_port = 8000
icecast_mountpoint = "tlis.mp3"
icecast_source_password = environment.get("ICECAST_SOURCE_PASSWORD")
output_bitrate_kbps = 256

# parameters for receiving stream from studio
harbor_mountpoint_name = "studio.mp3"
harbor_external_mountpoint_name = "extra.mp3"
harbor_port = 8100
harbor_source_password = environment.get("HARBOR_SOURCE_PASSWORD")

# recordings of the main stream, one file per hour; the curator lists, plays and deletes them (Záznamy)
replay_bitrate_kbps = 256
replay_root = "/replay"

# end of configuration options --------------------------------

time.zone.set("Europe/Bratislava")

# curator: it decides what plays from the calendar (segments, rules, priorities, Default).
# We ask it for the next item; it answers with an annotated request URI, or 204 when it has nothing
# (then the offline sound plays).
scheduler_url = environment.get(default="http://scheduler:3000", "SCHEDULER_URL")
scheduler_token = environment.get(default="", "SCHEDULER_TOKEN")
scheduler_stream = environment.get(default="tlis", "SCHEDULER_STREAM")
scheduler_headers = [("Authorization", "Bearer #{scheduler_token}")]

# one curator-fed source for a stream (calendar): asks for the next item, reports when it really went on air
def curator_source(stream) =
    def next() =
        try
            resp = http.get(timeout=5.0, headers=scheduler_headers, "#{scheduler_url}/api/liquidsoap/next?stream=#{stream}")
            if resp.status_code == 200 then
                let json.parse (item : {uri: string}) = resp
                log.info(label="curator", "#{stream} next: #{item.uri}")
                request.create(item.uri)
            else
                null
            end
        catch err do
            log.important(label="curator", "#{stream} next failed: #{err.kind}: #{err.message}")
            null
        end
    end
    s = request.dynamic(id="curator_#{stream}", retry_delay=5.0, next)
    s.on_track(synchronous=false, fun (m) -> begin
        log_id = m["tlis_log_id"]
        if log_id != "" then
            ignore(http.post(timeout=5.0, headers=scheduler_headers, data="", "#{scheduler_url}/api/liquidsoap/played?log_id=#{log_id}"))
        end
    end)
    s
end

curator = curator_source(scheduler_stream)

# Extra streams (mountpoints) created in the curator: each one gets its own output /<name>.mp3 fed only by its own
# calendar and Default (silence if that is empty). Synced every 30 s, so new streams start without a restart.
extra_streams = ref([])

def sync_extra_streams() =
    try
        resp = http.get(timeout=5.0, headers=scheduler_headers, "#{scheduler_url}/api/liquidsoap/streams")
        if resp.status_code == 200 then
            let json.parse (wanted : [{name: string}]) = resp
            names = list.map(fun (x) -> x.name, wanted)
            # start the new ones
            list.iter(fun (name) -> begin
                if not list.assoc.mem(name, extra_streams()) then
                    log.important(label="curator", "starting stream /#{name}.mp3")
                    o = output.icecast(
                        %mp3(bitrate=output_bitrate_kbps),
                        host=icecast_hostname, port=icecast_port, password=icecast_source_password,
                        mount="#{name}.mp3", nrj(mksafe(curator_source(name)))
                    )
                    extra_streams := list.add((name, o), extra_streams())
                end
            end, names)
            # stop the removed ones
            list.iter(fun (p) -> begin
                if not list.mem(fst(p), names) then
                    log.important(label="curator", "stopping stream /#{fst(p)}.mp3")
                    (snd(p)).shutdown()
                end
            end, extra_streams())
            extra_streams := list.filter(fun (p) -> list.mem(fst(p), names), extra_streams())
        end
    catch err do
        log.important(label="curator", "stream sync failed: #{err.kind}: #{err.message}")
    end
end

thread.run(delay=10.0, every=30.0, sync_extra_streams)

# get live stream from studio
# CAUTION - due to the reduced buffer length (default is 12 seconds), DO NOT use the crossfade() function on this source!
studio = input.harbor(harbor_mountpoint_name, port=harbor_port, password=harbor_source_password, buffer=6.0)

def to_studio(_, b)
    b
end

# after the studio: 3 s of silence, then the curator from the beginning of a song
def to_curator(_, b)
    curator.skip()
    (sequence([(blank(duration=3.0):source), b]):source)
end

main_stream = fallback(track_sensitive=false, transition_length=5.0, transitions=[to_studio, to_curator], [studio, curator])

# additional harbor input for out-of-studio streaming (on events etc.)
exterior_stream = input.harbor(harbor_external_mountpoint_name, port=harbor_port, password=harbor_source_password, buffer=15.0)
main_stream = fallback(track_sensitive=false, [exterior_stream, main_stream])

# Tell the curator whether the studio inputs are connected. That is what "live" means for the website and the
# calendar: the curator records each connected stretch as a live session.
def report_live() =
    try
        ignore(http.post(timeout=3.0, headers=scheduler_headers, data="",
            "#{scheduler_url}/api/liquidsoap/live?studio=#{studio.is_ready()}&extra=#{exterior_stream.is_ready()}"))
    catch err do
        log.important(label="curator", "live report failed: #{err.kind}: #{err.message}")
    end
end

thread.run(delay=10.0, every=5.0, report_live)

# A file scheduled to start exactly on time: the curator answers skip=true once its start time has come, and we cut
# the playing song so the curator source moves on to it (the curator hands it out as the next item).
def check_cue() =
    try
        resp = http.get(timeout=3.0, headers=scheduler_headers, "#{scheduler_url}/api/liquidsoap/cue?stream=#{scheduler_stream}")
        if resp.status_code == 200 then
            let json.parse (cue : {skip: bool}) = resp
            if cue.skip then
                log.important(label="curator", "cutting to the scheduled file")
                curator.skip()
            end
        end
    catch err do
        log.important(label="curator", "cue check failed: #{err.kind}: #{err.message}")
    end
end

thread.run(delay=15.0, every=2.0, check_cue)

# sinewave + noise when nothing else plays (curator down, or its Default is empty)
offline_sound = add(normalize=false, weights=[0.5, 0.05], [sine(440.0), noise()])
output_stream = fallback(track_sensitive=false, [main_stream, offline_sound])

# compress and normalize
output_stream = nrj(output_stream)

# the one public mountpoint /tlis.mp3 (extra mountpoints come from the curator, see sync_extra_streams above)
output.icecast(
    %mp3(bitrate=output_bitrate_kbps),
    host=icecast_hostname,
    port=icecast_port,
    password=icecast_source_password,
    mount=icecast_mountpoint,
    output_stream
)

# hourly recordings (file name = local start time); the curator serves them and deletes old ones
output.file(%mp3(bitrate=replay_bitrate_kbps),
    {time.string("#{replay_root}/tlis-replay-%Y-%m-%dT%H-%M-%S.mp3")},
    output_stream,
    reopen_when={0m}
)
