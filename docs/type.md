# How voice shapes the letters

Both the player and the MP4 writer call `picture()` on their own canvas. A take carries 12 loudness and pitch readings per word. The painter splits a word into graphemes, keeping joined scripts together.

| Signal | Effect |
| --- | --- |
| Force | Height asks for 0.065 + 0.935 × force^1.75 of the frame. Rows share the available height. After speech, a word settles to 52% of its height, or 85% for the last word, with a 0.2 s time constant. |
| Duration | A vowel gets 2.6 beats, a consonant 1. Width scales by (hold ÷ 0.075 s)^1.1, with a floor of 0.8. |
| Loudness | Weight starts at 0.02 + force^0.85 × (0.42 + 0.68 × loud). Stroke limits keep small letters open. |
| Pitch | The line average contributes 60%, the word median 40%, both measured from the middle of the whole take. A voice that varies by less than 4.5 semitones is spread, at most twofold. Thresholds at −4.5, −1.2, 3 and 7 semitones select five inks, from hot red to pale blue. A word without a measured pitch gets the middle ink. |
| Push | Add the push to force and clamp to 0–1. Positive pushes also multiply height by 1 + 0.9 × push. Width scales by 2^(0.9 × push). Row breaks stay fixed. |

Words enter 0.05 s early at 62% of full size. A spring at 30 rad/s with damping 0.62 opens them. Reduced motion fixes the cells in place and reveals each word at its start.

A line holds at most nine words. The painter scores up to four ways to break it into rows, and for each shot where those rows go. A row can sit behind the people, below their chins, or clear above their brows or hair where a head would hide too much. When rows in front are squeezed under a chin, a loud line gives the freed land to the rows behind. Until the people in a frame are found, every row stays in the lowest 42%. A joint bilateral filter uses the film to refine the mask edge. The gutter is 0.75% of the short side. Tall output reserves 210 pixels above, 385 below, 48 left and 150 right at 1080 × 1920.
