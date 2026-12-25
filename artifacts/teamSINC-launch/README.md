# Introducing the new TeamSinc workspace

| File | Use |
| --- | --- |
| `teamSINC-launch.mp4` | The film: 64 seconds, 1080 × 1920, for WhatsApp and other vertical places |
| `thumbnail.png` | Cover picture |
| `whatsapp-caption.txt` | Text to send with it |
| `ATTRIBUTION.md` | Where every part comes from |
| `source/` | Everything needed to change and render the film again |

## The idea

Three sentences about scattered work end with three full stops. The full stops become the three people of the logo. From then on each scene grows out of something in the scene before: the running step of an automation, a button, a tick, a progress bar, a bar of a chart. At the end the three people meet again.

| Seconds | Scene |
| --- | --- |
| 0 to 8 | Scattered work, the logo, the title |
| 8 to 15 | Automations |
| 15 to 20 | Gmail, Calendar and Meet, GitHub, MCP, Drive |
| 20 to 27 | Copilot |
| 27 to 31 | Knowledge base |
| 31 to 38 | Clients and their portal |
| 38 to 42 | Joining |
| 42 to 46 | Skills and learning |
| 46 to 50 | Expenses |
| 50 to 54 | Leadership overview |
| 54 to 58 | Chats, meetings, projects and goals |
| 58 to 64 | Closing |

## Before you share it

- The film shows features of the second release. Send it only when that release is live.
- Gmail, Calendar, Meet, Drive and GitHub work only after their access has been set up (`docs/integrations.md`). The film and the caption say "Available after account connection".
- All people, clients, amounts and messages are invented. The screens are real; they were not redrawn. The Copilot really created the task in the example, but its sentence came from a script instead of an AI provider, so that no data left the computer. Neither the sentence nor the name of a model is shown.

## Render it again

`source/film.html` plays the film in a browser when the folder is served by any web server. `film.js` holds the scenes, texts and times.

```
cd source
python music.py music.wav
node render.mjs frames
ffmpeg -framerate 30 -i frames/f%05d.jpg -i music.wav -af loudnorm=I=-14:TP=-1.5:LRA=11 -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -vf scale=out_color_matrix=bt709:out_range=tv -c:a aac -b:a 160k -ar 48000 -shortest -movflags +faststart ../teamSINC-launch.mp4
```

It needs Playwright with Chromium, FFmpeg, and Python with NumPy and SciPy. `assets.py` (also scikit-image and Pillow) is only needed after new pictures of the app were taken.

## Skills that were looked at

Read on 25 December 2026, nothing of them was installed or run.

| Skill | Why it was not used |
| --- | --- |
| [tenfoldmarc/video-edit-skill](https://github.com/tenfoldmarc/video-edit-skill) | Cuts recordings of a person speaking. Its setup installs system packages, no licence is stated, and Windows is described as untested |
| [artemnovitckii/claude-editing-skills](https://github.com/artemnovitckii/claude-editing-skills) | Edits recordings of a person speaking. `install.sh` is for macOS and Linux, downloads a model under GPL-3.0, and the sound is sent to an outside service |
| [Tools named by chatcut.io](https://chatcut.io/blog/claude-video-skills-and-tools) | An article by a seller of a video editor. The suitable tools in it build on Remotion, which needs a paid licence for companies with more than three employees |
| [Vincentwei1021/video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) | The closest match (Apache-2.0), but it also needs Remotion |

A web page, a browser and FFmpeg do the same without a licence question or code of others.
