# Chinese and English update

The README now has separate Chinese and English editions with links at the top. Both explain Expert Mental Models and Final Exam modes before local setup. The Chinese preview PDF has seven pages. Each README uses diagrams in its own language.

Choose 中文 or English at sign-in or in the sidebar. The choice persists in the browser and applies to new AI requests. Existing documents, answers and lessons keep their original text. PDF translations store their target language and use separate cache keys. The database migration adds one nullable column and retains old reader records.

English exam outlines support numbered headings and metadata labels such as Extracted content, Scoring points and Source. Scoring now uses a separate flag to decide when a model is needed; it no longer relies on a Chinese phrase in the feedback.

## Validation

- Frontend production build and backend TypeScript build passed.
- Ten localization tests passed, including concurrent request isolation, exam-outline parsing, scoring dispatch, English subject inference, HTTP translation caching and migration of legacy reader records. Run `npm run test:i18n --prefix backend`.
- Seventeen existing OpenRouter tests passed with `node --import tsx --test tests/openrouter.test.ts` from `backend/`.
- Browser checks covered sign-in, registration, language switching, retained form text, reload persistence, exam setup, practice and history pages, PDF rendering and the mobile menu.
- The seven-page PDF was rendered and checked. The two mode sections precede local setup.

Model integration tests used a local mock endpoint. They verify language instructions, routing, response handling and storage; they do not measure the accuracy or fluency of a live model.
