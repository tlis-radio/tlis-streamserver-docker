#!/usr/bin/liquidsoap

# music and jingles root folder
audio_root = "/music"
schedule_file = "scheduled.json"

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

# parameters for dumping stream to files
replay_bitrate_kbps = 256
replay_root = "/replay"

# end of configuration options --------------------------------

time.zone.set("Europe/Bratislava")

# playlist definitions
jingles = playlist(mode = "random",reload = 300, reload_mode = "seconds", "#{audio_root}/jingles/")

play0006 = playlist(mode = "randomize", reload = 1800, reload_mode = "seconds", "#{audio_root}/00h-06h")
play0612 = playlist(mode = "randomize", reload = 1800, reload_mode = "seconds", "#{audio_root}/06h-12h")
play1218 = playlist(mode = "randomize", reload = 1800, reload_mode = "seconds", "#{audio_root}/12h-18h")
play1824 = playlist(mode = "randomize", reload = 1800, reload_mode = "seconds", "#{audio_root}/18h-24h")

schedule_queue = request.queue(id="schedule_queue")

def queue_scheduled_audio()
    try
        current_date_time = time.string("%Y-%m-%dT%H:%M")
        print("Current hour is #{current_date_time}")

        file_content = file.contents("#{audio_root}/planovane_relacie/#{schedule_file}")

        if file_content == "" or file_content == "[]" then
            print("Nič neni naplanovane.")
        else
            let json.parse (shows : [{"date_times" as date_times: [string], "audio" as audio: string}]) = file_content

            list.iter(
                fun(show) ->
                    list.iter(
                        fun(date_time)->
                            if date_time == current_date_time then
                                request_path = "#{audio_root}/planovane_relacie/#{show.audio}"
                                req = request.create(request_path)
                                schedule_queue.push(req)
                                print("Queued scheduled audio: #{request_path}")
                            end
                    ,
                    show.date_times
                    )
                , 
                shows
            )
        end

    catch err do
        print("Scheduler error: #{err.kind}: #{err.message}")
    end
end

thread.run(every=60., queue_scheduled_audio)

# curator (scheduler web app): it decides what plays from the calendar (segments, rules, priorities, Default).
# We ask it for the next item; it answers with an annotated request URI, or 204 when it has nothing
# (then the time-of-day folders below play, as before).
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

# select tracks from playlists based on time of day
fallback_music = switch([
    ({ 0h-6h }, play0006),
    ({ 6h-12h }, play0612),
    ({ 12h-18h }, play1218),
    ({ 18h-0h }, play1824)
])

# add jingles
fallback_rotation = rotate(weights=[1,3],[jingles, fallback_music])

# add scheduled audio to fallback rotation:
#   1. one-off files from planovane_relacie/scheduled.json
#   2. the curator (calendar segments, Default)
#   3. the old time-of-day folders, if the curator is down or has nothing
# track_sensitive: a switch always waits for the current song to end
fallback_rotation = fallback(
    track_sensitive=true,
    [
        schedule_queue,
        curator,
        fallback_rotation
    ]
)

# force the fallback rotation to start at the beginning of a song when disconnecting the studio stream
def on_studio_disconnect() =
    # fallback_music.skip()
    fallback_rotation.skip()
end

# get live stream from studio
# studio = input.harbor(harbor_mountpoint_name, port=harbor_port, password=harbor_source_password, on_disconnect=on_studio_disconnect)
# CAUTION - due to the reduced buffer length (default is 12 seconds), DO NOT use the crossfade() function on this source!
studio = input.harbor(harbor_mountpoint_name, port=harbor_port, password=harbor_source_password, buffer=6.0)

def to_studio(_, b)
    b
end

# insert short silence after studio stream before switching back to fallback_rotation
def to_fallback(_, b)
    fallback_rotation.skip()
    # sequence([blank(duration=1.0), fade.in(duration=3.0, type="sin", b.source)])
    (sequence([
        # (fade.out(duration=1.0, type="sin", a):source), 
        (blank(duration=3.0):source),
        b
    ]):source)
end

main_stream = fallback(track_sensitive=false, transition_length=5.0, transitions=[to_studio, to_fallback], [studio, fallback_rotation])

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
# the playing song so the fallback moves on to it (the curator hands it out as the next item).
def check_cue() =
    try
        resp = http.get(timeout=3.0, headers=scheduler_headers, "#{scheduler_url}/api/liquidsoap/cue?stream=#{scheduler_stream}")
        if resp.status_code == 200 then
            let json.parse (cue : {skip: bool}) = resp
            if cue.skip then
                log.important(label="curator", "cutting to the scheduled file")
                fallback_rotation.skip()
            end
        end
    catch err do
        log.important(label="curator", "cue check failed: #{err.kind}: #{err.message}")
    end
end

thread.run(delay=15.0, every=2.0, check_cue)

# generate sinewave + noise as backup sound when no fallback playlists are available
offline_sound = add(normalize=false, weights=[0.5, 0.05], [sine(440.0), noise()])

# use studio when available, use fallback when studio goes offline
output_stream = fallback(track_sensitive=false, [main_stream, offline_sound])

# stream silence if all audio sources fail
# output_stream = mksafe(output_stream)

# keep a copy of the output stream without final compression and normalization
output_stream_uncompressed = output_stream

# compress and normalize
output_stream = nrj(output_stream)

# stream to icecast server: the one public mountpoint /tlis.mp3
# (the legacy mirrors /tlis-private.mp3, /tlis_unprocessed.mp3 and /studio.mp3 were dropped; extra mountpoints come
# from the curator, see sync_extra_streams above)
output.icecast(
    %mp3(bitrate=output_bitrate_kbps),
    host=icecast_hostname,
    port=icecast_port,
    password=icecast_source_password,
    mount=icecast_mountpoint,
    output_stream
)

# save stream to file (generate replay files)
output.file(%mp3(bitrate=replay_bitrate_kbps),
    {time.string("#{replay_root}/tlis-replay-%Y-%m-%dT%H-%M-%S.mp3")},
    output_stream,
    reopen_when={0m}
)

output.file(%mp3(bitrate=replay_bitrate_kbps),
    {time.string("#{replay_root}/tlis-replay-raw-%Y-%m-%dT%H-%M-%S.mp3")},
    output_stream_uncompressed,
    reopen_when={0m}
)


# periodically clean old recordings
#thread.when(every=3600.0, { true },
#    fun () -> list.iter(fun(msg) -> log(msg, label="archive_cleaner"),
        # list.append(
            # process.read.lines("find #{replay_root}/* -type f -mtime +#{replay_keep_days} -delete"),
#            process.read.lines("find #{replay_root}/* -type f -mtime +#{replay_keep_days} -delete")
        # )
#    )
#)