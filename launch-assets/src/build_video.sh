#!/usr/bin/env bash
# Build launch clip: title 2.5s + LIVE Playwright recording steps 1-3 + UI still step 4 + illustration step 5 + end card. Captions burned in. H.264 MP4.
# usage: build_video.sh <169|11> ; needs _work/vid169|vid11 (video_record.py) and _work/vidcards (vid_cards.py)
set -e; cd "$(dirname "$0")/.."
T=$1; if [ "$T" = 169 ]; then R=vid169; S=1920x1080; OUT=airbag-launch-clip-1920x1080.mp4; else R=vid11; S=1080x1080; OUT=airbag-launch-clip-1080x1080.mp4; fi
S1=$(python3 -c "import json;print(max(0,json.load(open('_work/$R/marks.json'))['s1']-0.2))")
E=$(python3 -c "import json;print(json.load(open('_work/$R/marks.json'))['s3end']+0.2)")
C=_work/vidcards; V="scale=${S/x/:}:flags=lanczos,fps=25,format=yuv420p,setsar=1"
ffmpeg -loglevel error -y \
 -loop 1 -t 2.5 -i $C/title_$T.png -ss $S1 -to $E -i _work/$R/live.webm \
 -loop 1 -t 3.5 -i $C/still4_$T.png -loop 1 -t 3.5 -i $C/still5_$T.png -loop 1 -t 3 -i $C/end_$T.png \
 -filter_complex "[0]$V,fade=t=in:d=0.3[a];[1]$V[b];[2]$V[c];[3]$V[d];[4]$V,fade=t=out:st=2.6:d=0.4[e];[a][b][c][d][e]concat=n=5:v=1:a=0[v]" \
 -map "[v]" -c:v libx264 -preset slow -crf 18 -movflags +faststart -an $OUT
ffprobe -v error -show_entries format=duration -of csv=p=0 $OUT
