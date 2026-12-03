# Documentation sources

The project root contains the Chinese and English READMEs. Rendered diagrams and their editable SVG files are in `../assets/`. The Chinese PDF is `../Black_Dog_README_7pages.pdf`.

The figure scripts use Python 3 and the bundled Lucide icons. Run the two `build_*_illustrated.py` scripts first, then `build_english_figures.py`. Export their SVG files with Inkscape and copy the outputs into `../assets/`. The English conversion also needs `lxml` and Pillow.

`build_readme_pdf.py` rebuilds the seven-page Chinese PDF from the root README and the two Chinese figure PDFs. It needs PyMuPDF, fontTools, Noto Sans CJK and DejaVu Sans Mono at the Linux paths shown in the script. The script checks page count and text bounds, and writes page previews under `tmp/pdfs/`.

Lucide icons: https://github.com/lucide-icons/lucide. License: `lucide/LICENSE.txt`.
