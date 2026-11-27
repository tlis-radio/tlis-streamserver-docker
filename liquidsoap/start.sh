#!/bin/sh
# run liquidsoap as user walkman
exec su -c 'liquidsoap /tlis-station.liq' walkman
