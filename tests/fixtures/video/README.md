# Video test fixtures

Small synthetic clips (generated with FFmpeg's `testsrc2`, `sine` and `color` sources, so there is no third-party footage) used by the Video Compressor tests. Each is a few seconds long.

| File | Contents | Used for |
|---|---|---|
| `h264-aac-320x180.mp4` | H.264 + AAC, 3 s | normal MP4 with audio |
| `h264-aac-1280x720.mp4` | H.264 + AAC, 3 s | size reduction (720p to 480p/360p) |
| `h264-silent-320x180.mp4` | H.264, no audio | no-audio videos |
| `vp9-opus-320x180.webm` | VP9 + Opus | WebM input and output |
| `hevc-aac-320x180.mp4` | H.265 + AAC | unsupported-codec error |
| `tiny-flat-320x180.mp4` | a flat grey picture at a very low bitrate | re-encoding makes it larger, so the original is kept |

Regenerate with (needs `ffmpeg` with libx264, libx265 and libvpx-vp9):

```sh
V="testsrc2=size=320x180:rate=24"; A="sine=frequency=440:sample_rate=48000"
ffmpeg -f lavfi -i $V -f lavfi -i $A -t 3 -c:v libx264 -preset veryfast -b:v 1M -pix_fmt yuv420p -c:a aac -b:a 64k h264-aac-320x180.mp4
ffmpeg -f lavfi -i $V -t 3 -c:v libx264 -preset veryfast -b:v 1M -pix_fmt yuv420p -an h264-silent-320x180.mp4
ffmpeg -f lavfi -i "testsrc2=size=1280x720:rate=24" -f lavfi -i $A -t 3 -c:v libx264 -preset veryfast -b:v 2M -pix_fmt yuv420p -c:a aac -b:a 64k h264-aac-1280x720.mp4
ffmpeg -f lavfi -i $V -f lavfi -i $A -t 3 -c:v libx265 -preset veryfast -b:v 500k -x265-params log-level=none -tag:v hvc1 -c:a aac -b:a 64k hevc-aac-320x180.mp4
ffmpeg -f lavfi -i $V -f lavfi -i $A -t 3 -c:v libvpx-vp9 -b:v 300k -deadline realtime -cpu-used 8 -c:a libopus -b:a 64k vp9-opus-320x180.webm
ffmpeg -f lavfi -i "color=c=gray:size=320x180:rate=24" -f lavfi -i $A -t 3 -c:v libx264 -preset veryslow -crf 45 -pix_fmt yuv420p -c:a aac -b:a 16k tiny-flat-320x180.mp4
```

The 20-second 4K stress sample is not stored: `tests/e2e/video-stress.mjs` generates it in the browser.
