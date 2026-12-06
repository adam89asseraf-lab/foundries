# Find a font from a picture: feasibility test

Not part of the site. Scripts that test how well a picture of text can be matched to the
library's own specimens. `prep.py` cuts text lines from the specimens, `queries.py` builds test
pictures with known answers, `embed_generic.py` matches them with pretrained image models (run by
the "Find-by-image test" workflow on this branch), and `score.py` ranks fonts by comparing small
tiles of the text.

The font-trained matcher (`cnn.py`, `train.py`, `embed_cnn.py`) was trained on a CPU outside
Actions; `results/metrics.json` holds the scores, `sheet.py` draws the contact sheets.
