# User guide

Studio runs on Windows x64 in Premiere Pro versions that support CEP panels. The panel and interactive demos are in Arabic. This guide uses English translations of the controls.

## Choose a workflow

| Goal | Setting |
| --- | --- |
| Keep the strongest take and skip false starts | Default |
| Give Gemini specific editing instructions | Custom |
| Trim silence without sending audio to Gemini | F2 → Selection source → Local only |

For Gemini, sign in through the panel using Edge or Brave. Studio uses a separate browser profile. Automatic mode can send the selected audio and prompt to Gemini. Local mode also accepts a prepared guide file under Help.

## Edit a talking-head clip

1. Start with one clip and its linked audio at normal speed. Check the duration below the lens.
2. Choose Default or enter a Custom instruction such as “Keep the last complete take of each line. Leave the pauses after questions.”
3. Click the lens once. You can cancel before import starts.
4. Play through the new **_CUT** sequence. Listen for clipped words at each edit and check sync. Adjust the gap between cuts in frames under Rhythm for your next pass.

Keep the **LJ_SmartCut** folder with the project. Premiere may reference files inside it.

## Troubleshooting

- **Missing panel** — Check **Window → Extensions (Legacy)** and confirm your Premiere build supports CEP.
- **Engine unavailable** — Run the engine check under System. If files are missing, extract the full ZIP and run the installer again.
- **Repeated takes remain** — A sequence ending in **_CUT_SILENCES** means Studio trimmed pauses only. Check the last message under Help and your Gemini sign-in.
- **Overlapping voices** — Studio cannot isolate two people speaking at the same time on the same audio track.

[Report a problem](https://github.com/mohameddseyam-cell/LJ-Smart-Cut-Studio/issues/new) with your Premiere version and the error message. Remove private paths and client information.
