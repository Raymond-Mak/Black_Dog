<p align="center">
  <img src="frontend/public/black-dog.png" width="128" alt="Black Dog mascot" />
</p>

<h1 align="center">Black Dog: Expert Mental Models × AI-Powered Learning Loops</h1>

<p align="center">
  Turn course materials into an AI learning loop for reading, studying, practice, diagnosis, and continued improvement.
</p>

<p align="center">
  <img alt="Node.js 22.12+" src="https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=nodedotjs&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-Full--stack-3178C6?logo=typescript&logoColor=white" />
  <img alt="GLM 5.3 Flash" src="https://img.shields.io/badge/LLM-GLM--5.3--Flash-F59E0B" />
  <img alt="SQLite" src="https://img.shields.io/badge/Storage-SQLite-003B57?logo=sqlite&logoColor=white" />
</p>

<p align="center">
  <a href="docs/assets/black-dog-demo.mp4">15-second demo</a>
  ·
  <a href="docs/GLM接入.md">GLM setup</a>
  ·
  <a href="docs/学习闭环详解.md">Learning loop design</a>
</p>

[中文](README.md) | English

## Why I built Black Dog

On March 7, 2026, Ihtesham Ali posted a story on X about an MIT graduate student who used NotebookLM to learn a semester's worth of material in 48 hours.[1]

According to the post, the student uploaded textbooks, papers and lecture notes to NotebookLM. He asked which mental models experts used in the field and where they disagreed, then tested his understanding with questions. When he got something wrong, he asked why and returned to the relevant source.

[Read the original post](https://x.com/ihtesham2005/status/2030214970353602806) · [Read an excerpt saved that day](https://hypothes.is/users/pramodas)

> The post does not provide a verifiable student identity or exam record. The 48-hour claim is the author's account; it is not evidence of Black Dog's learning outcomes.

I built Black Dog to make that approach easier to keep using. Upload your course materials, find the main ways of thinking about the subject, study one model, and test whether you can use it. Black Dog uses your recorded answers when planning later practice.

### What a mental model means here

When you start a course, definitions and formulas can feel disconnected. A mental model connects them to a problem: where to start, which variables matter, how to reason through it, and when the method applies.

Each model in Black Dog has related concepts, examples and source references. Choose a branch for guided study or go straight to practice. Your answers stay in History so you can review them and use them to plan later quizzes.

Reading and practice share the same workspace. If a paragraph in a paper is unclear, select it and ask Black Dog Assistant. If you understand a model but cannot apply it, work through an example with Black Dog Tutor, then try a few questions.

## How learning works

Black Dog uses AI to extract mental models from your materials. Choose a model to open a lesson or create practice questions. Quiz results update your learner profile, which later question plans can use.

![Black Dog's four areas: materials, mental models, guided study, and practice with History](docs/assets/black-dog-framework.en.png)

### Two main features

Each model branch explains the problem it addresses, how its variables relate, the steps for solving a problem, and the conditions under which the method works. Lessons and questions stay focused on that branch.

Black Dog records quiz performance by model and concept in History. Turn on “Focus on weak areas” to give concepts you have struggled with more attention in the next question plan.

Black Dog Assistant helps with passages in the PDF reader. Black Dog Tutor answers questions about the current model or lesson step and helps you review quiz answers.

## Materials and mental models

### Reading your materials

Keep a course's slides, textbooks, notes and papers in one folder. Paste text or upload PDF, PPTX, DOCX, XLSX, TXT, Markdown and common image files. Black Dog uses these materials to build models and retrieve relevant passages during study.

PDF Reader keeps the original page on the left, selected translations in the middle, and Black Dog Assistant on the right. Select a passage to annotate or translate it. You can then ask the assistant about a term or a step in the argument.

Annotations and translations retain their page numbers and selection positions. Repeated translations can reuse the cache, with Chinese and English results stored separately. Reader currently needs a PDF with selectable text. Image extraction is a separate import feature; scanned PDFs cannot yet be read through Reader's selection tools.

### Thinking Map

Thinking Map drafts candidate models from the materials, then reviews them and merges overlaps. Each branch addresses a class of problems.

| Part of a model | What it helps you understand |
| --- | --- |
| Core problem | What the method is for |
| Variables and mechanisms | What affects the result, and how |
| Solution procedure | How to work through an actual problem |
| Prerequisites and common mistakes | What to learn first and where reasoning often goes wrong |
| Limits and sources | When the method applies and where to check the original explanation |

For example, a model of Bayesian updating could start with the relationship between prior belief, evidence and posterior belief. A worked example could then check whether you have reversed the direction of a conditional probability. This is an illustration of the structure, not a built-in course or a measured result.

You can generate a suggested study order for the models in a folder. If you have an exam outline, Final Exam mode can organize study around that scope instead. 

## Guided study, practice and review

### Guided study

Start with the model's main problem and diagram, then work through its concepts and mechanism. Worked examples, common mistakes and quick checks follow. Depending on the subject, a lesson can also include a derivation, code walkthrough or case analysis.

Black Dog Tutor has the current model and lesson step as context, along with relevant materials and recorded weak areas. Ask it to explain a step, try another example, or point out a likely confusion. After a quiz, you can discuss the questions and your answers on the results page.

Your place in the lesson is saved. Quick checks help identify concepts that need more work and suggest what to practice next.

### Practice and History

Choose a model branch, question types, counts and difficulty. Black Dog first creates a plan with the concepts each question should cover, then generates the questions. It supports multiple-choice, short-answer, analysis and calculation questions.

After submitting, review the score, reference answer, explanation and errors for each question. History stores your answers and scores. Your learner profile estimates mastery from recorded performance and updates as you complete more questions.

Use recurring mistakes to decide which model to revisit. After reviewing its explanation, try another set with “Focus on weak areas” enabled.

### Getting started

1. Create a course folder and upload your materials. Open PDF Reader when you want to read a document passage by passage.
2. Generate a Thinking Map. Check each model's main problem, prerequisites and sources, then choose a branch.
3. Work through the diagram and examples. Ask Black Dog Tutor when something is unclear, then complete the quick checks and a quiz.
4. Review the results and History. Revisit the models behind your weak concepts before the next practice set.

## Two learning modes

Use Expert Mental Models mode to get an initial grasp of a field. Use Final Exam mode when you have a defined exam scope and need to prepare for it.

![Expert Mental Models and Final Exam modes, with Black Dog at the center and a shared practice loop](docs/assets/black-dog-modes.en.png)

### Expert Mental Models

Black Dog looks for recurring problems in the course materials, then organizes the variables, mechanisms and reasoning steps used to address them. It reviews candidate models and merges duplicates so you can see the main approaches before studying one in detail.

For a course on computer architecture, a cache model might ask why caching speeds up access and when the benefit is small. You could connect hit rate, access cost and locality, then work through an example to check your reasoning.

### Final Exam

Provide the exam syllabus, topics marked by your teacher, or past-paper materials. Black Dog drafts an outline that you can edit before generating the exam map. It groups the outline into modules while retaining individual topics, question formats and scoring points. Course materials supply definitions and explanations; the outline sets the scope for lessons and questions.

## Choosing and using a mode

| | Expert Mental Models | Final Exam |
| --- | --- | --- |
| Starting point | Slides, textbooks or papers | Course materials and an exam outline you have checked |
| Organization | Models built around core problems, with overlaps merged | Modules that retain the outline's topics and scoring points |
| Lesson focus | Variable relationships, mechanisms, solution steps and limits | Mapping topics to explanations and examples, then checking for omissions and attempting to fill them |
| Practice | Understanding and applying the selected model | Questions on the current module's exam topics, with configurable types and counts |

### Preparing for an exam

1. Upload the course materials. In Final Exam mode, add the syllabus, focus documents or past papers. You can also write instructions about what is and is not in scope.
2. Generate the outline, check its scope and sources, and correct missing or mistaken information. You can import an existing Markdown outline from a `.md` file. AI outline generation requires a configured model provider.
3. Set the counts for multiple-choice, short-answer, analysis and calculation questions, then generate the exam map. Within a module, check where each topic will be taught. You can adjust the question types, counts and difficulty before practice.

### After choosing a mode

Both modes include Black Dog Tutor, guided explanations, examples, quick checks and History. Review mistakes after each quiz and use “Focus on weak areas” for further practice. Final Exam mode defaults to the exam's question types; an existing recommendation from a lesson takes precedence when available.

The Chinese interface calls Expert Mental Models mode “思维模型模式”. You can use it when first studying a course, then create an exam map from your teacher's outline as finals approach.

> Check generated outlines and explanations against the sources. Coverage checks look for mentions of topics and attempt to fill omissions; they do not establish that every topic has been taught thoroughly. Confirm suggested priorities against your teacher's requirements or the source questions.

## Run locally

Use Node.js 22.12 or later and npm 9 or later. Install dependencies from the project root and copy the configuration template:

```bash
npm ci --prefix backend
npm ci --prefix frontend
cp backend/.env.example backend/.env
```

On Windows, you can copy the file manually and rename it to `.env`. In `backend/.env`, choose `LLM_PROVIDER` and fill in the API key and model settings. The project supports OpenRouter, GLM and DeepSeek. Generating content with a real model requires valid credentials.

Open two terminals and start the backend and frontend separately:

```bash
npm run dev --prefix backend
npm run dev --prefix frontend
```

Open [http://localhost:5173](http://localhost:5173). The backend uses port 3001 by default. Configuration notes are in [OpenRouter/GPT setup](docs/GPT接入.md), [GLM setup](docs/GLM接入.md), [DeepSeek setup](docs/deepseek接入.md) and [Windows setup](docs/WINDOWS_SETUP.md). Those detailed guides are currently in Chinese.

### Story source

[1] Ihtesham Ali, X, March 7, 2026: [original post](https://x.com/ihtesham2005/status/2030214970353602806). A [Hypothesis excerpt](https://hypothes.is/users/pramodas) saved that day preserves the post's text.
