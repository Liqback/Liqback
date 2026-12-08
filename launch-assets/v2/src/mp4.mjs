/**
 * Turns the recorded WebM clips into H.264 MP4 for X, with a full ffmpeg (the one Playwright ships cannot
 * write MP4). One encode at a time, two threads. Nothing is downloaded.
 *
 *   node launch-assets/v2/src/mp4.mjs "E:/Claude/tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin/ffmpeg.exe"
 *   node launch-assets/v2/src/mp4.mjs            ffmpeg from the FFMPEG variable, or from PATH
 *
 * COLOUR. record.mjs feeds JPEG screenshots to Playwright's ffmpeg, so the WebM holds BT.601 colour and says
 * nothing about it; a player that assumes BT.709 for HD shows the orange a little yellow (#FE5800 for #FF4D00).
 * So this script (1) marks each WebM as BT.601 in place, without re-encoding, and (2) converts to BT.709 for
 * the MP4 and tags it, which is what players expect of HD H.264.
 *
 * For X: yuv420p, a constant 30 fps, faststart, no audio track. ffprobe (beside ffmpeg) reports each file.
 */
import { spawnSync } from "node:child_process";
import { existsSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { FILE_PREFIX, OUT } from "./lib.mjs";

const ffmpeg = process.argv[2] ?? process.env.FFMPEG ?? "ffmpeg";
const besideFfmpeg = join(dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
const ffprobe = existsSync(besideFfmpeg) ? besideFfmpeg : "ffprobe";
const CLIPS = [`${FILE_PREFIX}-clip-1920x1080`, `${FILE_PREFIX}-clip-1080x1080`];
const FPS = 30;

const run = (bin, args) => {
  const r = spawnSync(bin, args, { encoding: "utf8" });
  if (r.error) throw new Error(`${bin} did not start: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${bin} exited with ${r.status}\n${r.stderr}`);
  return r.stdout;
};
const probe = (file) =>
  Object.fromEntries(
    run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=codec_name,profile,width,height,pix_fmt,color_space,color_primaries,color_transfer,avg_frame_rate,r_frame_rate,nb_read_frames:format=duration", "-of", "default=nw=1", file])
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => line.split("=")),
  );
const audioStreams = (file) => run(ffprobe, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]).trim();

for (const name of CLIPS) {
  const webm = join(OUT, `${name}.webm`);
  const mp4 = join(OUT, `${name}.mp4`);
  if (!existsSync(webm)) throw new Error(`${name}.webm is missing: record it first (record.mjs)`);

  // 1. Say what the WebM holds (BT.601, limited range). A copy of the stream: no picture changes.
  if (!["smpte170m", "bt470bg"].includes(probe(webm).color_space)) {
    const tagged = join(OUT, `${name}.tagged.webm`);
    run(ffmpeg, ["-v", "error", "-y", "-i", webm, "-map", "0:v:0", "-c", "copy", "-bsf:v", "vp9_metadata=color_space=bt601:color_range=tv", "-colorspace", "smpte170m", "-color_range", "tv", "-an", tagged]);
    renameSync(tagged, webm);
    console.log(`${name}.webm: marked as BT.601 (stream copied, not re-encoded)`);
  }

  // 2. H.264 for X, converted to BT.709.
  run(ffmpeg, [
    "-v", "error", "-y", "-i", webm, "-map", "0:v:0", "-an",
    "-vf", "scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=tv:out_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
    "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-level:v", "4.2",
    "-r", String(FPS), "-fps_mode", "cfr",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-movflags", "+faststart", "-threads", "2", mp4,
  ]);

  for (const file of [webm, mp4]) {
    const p = probe(file);
    const audio = audioStreams(file);
    console.log(
      `${file.slice(OUT.length + 1)}: ${p.codec_name}${p.profile ? ` ${p.profile}` : ""}, ${p.width}x${p.height}, ${p.pix_fmt}, matrix ${p.color_space} / primaries ${p.color_primaries} / transfer ${p.color_transfer}, ` +
        `${p.avg_frame_rate} fps (${p.nb_read_frames} frames), ${Number(p.duration).toFixed(2)} s, ${statSync(file).size.toLocaleString("en-US")} bytes, ${audio ? "HAS AUDIO" : "no audio track"}`,
    );
    if (audio) throw new Error(`${file} has an audio track`);
    if (p.avg_frame_rate !== `${FPS}/1` || p.r_frame_rate !== `${FPS}/1`) throw new Error(`${file} is not a constant ${FPS} fps`);
  }
}
