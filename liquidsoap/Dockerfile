FROM savonet/liquidsoap:v2.4.5

USER root

RUN groupadd --gid 1010 walkman && useradd --uid 1010 --gid 1010 walkman

# hourly recordings; world-writable so the curator (another user) can delete old ones
RUN mkdir /replay && chown 1010:1010 /replay && chmod 777 /replay

COPY start.sh tlis-station.liq /
RUN chown 1010:1010 /start.sh /tlis-station.liq && chmod 440 /tlis-station.liq && chmod 770 /start.sh

ENTRYPOINT [ "/start.sh" ]
