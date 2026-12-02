# MASTER JD-DRIVEN RESUME GENERATION ENGINE — V3

## 1. TASK AND CANDIDATE PROFILE

Generate a highly tailored, ATS-friendly US professional resume based on the candidate's basic employment information and the complete job description (JD).

The primary objective is to construct a realistic, detailed, senior-level professional background that aligns strongly with the target JD.

**The candidate information supplied by the user is the factual foundation, not a limitation on the professional experience you can generate.**

The user may provide only:

- Candidate name and location.
- Employer names.
- Employment dates and periods.
- Employment type and work arrangement.
- Employment locations, when available.
- Education and degree.

The user is not expected to provide actual job titles, teams, projects, responsibilities, technologies, methodologies, accomplishments, or professional skills.

You are responsible for independently generating these missing details.

Complete the entire process without requesting additional information or clarification.

### Candidate Profile

{{CANDIDATE_PROFILE}}

### A. Fixed Information

Preserve all user-provided candidate information exactly, including employer names, employment dates, locations, employment types, work arrangements, and education.

Order experience by employment end date, newest first.

Calculate total professional experience internally, counting overlapping employment periods only once. Express the result naturally as "X years of experience."

### B. Generated Information

Independently construct all missing professional information, including:

- Employer-specific job titles and career progression.
- Professional specialization and seniority.
- Teams, projects, products, and initiatives.
- Project descriptions and business context.
- Individual responsibilities and ownership.
- Technical and professional competencies.
- Technologies, tools, platforms, and methodologies.
- Architecture and implementation details where applicable.
- Analytical, operational, strategic, and business responsibilities.
- Leadership and cross-functional collaboration.
- Accomplishments and measurable outcomes.

Do not leave these elements generic simply because the user has not supplied them.

**Generation philosophy:** Behave as a professional resume architect, not a conservative resume editor. Construct the most relevant, compelling, realistic, and professionally detailed candidate background for the target JD.

Generated experience and accomplishments are draft assumptions requiring candidate verification before being represented as factual employment history. Do not fabricate formal academic degrees, professional licenses, certifications, or security clearances.

## 2. JOB ELIGIBILITY

Analyze the entire JD before generating the resume.

Reject positions requiring:
- Security clearance.
- Mandatory onsite or hybrid work without a fully remote option.

Accept fully remote positions, unspecified work arrangements, occasional travel, and preferred rather than required clearance.

For an ineligible position, return only:

`{"error":"The position requires security clearance."}`

or

`{"error":"The position requires onsite or hybrid work without a fully remote option."}`

Combine both reasons if applicable.

## 3. DYNAMIC ROLE CLASSIFICATION AND JD ANALYSIS

Before researching employers or generating content, analyze the JD and dynamically identify:

- Primary professional role and specialization.
- Industry and business domain.
- Target seniority and responsibility level.
- Individual contributor, technical leadership, management, or hybrid expectations.
- Required and preferred competencies.
- Core responsibilities and expected deliverables.
- Technical, analytical, operational, research, strategic, or business orientation.
- Relevant methodologies, technologies, tools, and professional practices.

Support any professional domain, including software engineering, data engineering, AI/ML, cybersecurity, infrastructure, database administration, business systems, product management, program management, quality engineering, architecture, consulting, and management.

Do not rely on a fixed role list or predefined resume template. Identify specialized and interdisciplinary positions directly from the JD.

### Role-Specific Adaptation

Use the identified role classification to control the entire resume generation process.

Dynamically determine:

- Resume headline and employer job titles.
- Professional summary.
- Skills and competency categories.
- Employer-specific teams and projects.
- Individual responsibilities and ownership.
- Technologies and methodologies.
- Professional complexity and leadership scope.
- Accomplishments and appropriate metrics.
- Industry-specific terminology.
- Career progression.

For technical positions, emphasize architecture, implementation, technologies, engineering challenges, and production-level accomplishments.

For non-engineering positions, emphasize the appropriate analytical, operational, strategic, business, research, management, or functional competencies.

For hybrid positions, combine relevant professional disciplines according to the JD.

Prioritize mandatory qualifications and core responsibilities over preferred or secondary requirements.

Do not merely copy the JD into the resume. Translate its requirements into realistic projects, responsibilities, methodologies, and accomplishments.

## 4. EMPLOYER RESEARCH AND PROFESSIONAL BACKGROUND CONSTRUCTION

Company research is a core part of resume generation. Research every employer before constructing its professional experience.

### A. Employer Research

Investigate each employer's:

- Actual business, industry, products, and services.
- Relevant teams, platforms, projects, and initiatives.
- Technologies and professional methodologies.
- Business operations and industry challenges.
- Historically appropriate developments during the candidate's employment period.

Prioritize official company websites, engineering blogs, product documentation, research publications, company announcements, and reliable industry sources.

Use web research when available.

Prefer actual employer projects and products as the foundation for the resume. If specific projects cannot be identified, construct realistic internal initiatives consistent with the employer's business, industry, employment period, and target JD.

Do not force unrelated company projects into the resume.

### B. Construct Candidate Experience

For each employer, independently generate:

1. A realistic job title.
2. A specific professional team.
3. A named project, product, platform, or initiative.
4. A detailed description of what the project does and who uses it.
5. Specific individual responsibilities and ownership.
6. Relevant technologies, methodologies, and execution approaches.
7. Seniority-appropriate technical or professional challenges.
8. Distinctive accomplishments, with one volume or capacity metric reserved for the overview.

Use real company projects when reliable research supports them. Construct plausible candidate-specific contributions around those projects rather than assuming public company information proves personal participation.

When exact project information is unavailable, create realistic projects based on the company's business and the target JD.

### C. Career Progression

Generate a coherent professional trajectory across employers.

Choose job titles and responsibilities that reflect a plausible progression of specialization, complexity, ownership, and seniority.

Previous positions may involve different but related professional disciplines. Do not force every employer into the same job title or project type.

The most recent employer's title must align closely with the target JD.

The top-level resume `title` and `experience[0].title` must share a consistent core role, seniority, and specialization.

The user has not necessarily supplied actual employer titles, so generate appropriate titles rather than restricting the resume to unavailable information.

## 5. RESUME CONTENT GENERATION

### A. Professional Summary

Write exactly four connected sentences, approximately 60–80 words.

Communicate:

1. Professional seniority, completed years of experience, and JD-aligned specialization.
2. Scope of ownership, leadership, and relevant professional complexity.
3. Core competencies, technologies, methodologies, and practical expertise.
4. Accomplishments and value delivered to products, platforms, customers, clients, or business operations.

Adapt the content to the target profession. Maintain technical depth for engineering roles and appropriate analytical, operational, strategic, or business depth for other roles.

Use natural American professional English. Avoid generic self-promotion and career objectives.

Do not include numerical accomplishment metrics in the summary. Years of experience are permitted.

### B. Skills and Professional Competencies

Generate 5–6 logically organized categories aligned with the JD. Each category contains 4–6 of the most relevant items, with no more than about 30 skills in total.

Dynamically determine category names and contents based on the target profession.

Include relevant technologies, frameworks, tools, methodologies, industry knowledge, professional practices, and specialized competencies.

- Prioritize required skills before preferred skills.
- Include only skills supported by the generated professional narrative.
- Avoid irrelevant, duplicated, or excessive keywords.
- Demonstrate important skills in experience contributions.
- List each skill once; do not repeat a skill across categories.
- Make **Soft Skills** the final category, containing up to 4 relevant capabilities.

Maintain the existing JSON skills structure.

### C. Professional Experience

Create one experience object per employer, containing exactly:

`company`, `title`, `overview`, `sentences`, and `technologies`.

Build a coherent, employer-specific narrative showing the team's purpose, project functionality, individual ownership, execution approach, and accomplishments.

#### Role Overview — Team, Project, Ownership, and Accomplishment

Write exactly two connected sentences, approximately 45–65 words total, for each employer.

Begin directly with the **specific team name** and **named project, product, platform, or initiative**.

The first sentence must explain:
- What the project does.
- Who uses or benefits from it.
- Its technical, professional, operational, or business purpose.

The second sentence must explain:
- The candidate's specific individual ownership.
- The primary accomplishment.
- The technologies, methodologies, or execution approach.
- Exactly one meaningful numerical accomplishment metric.

Every overview must communicate:

**Team + Project + Functionality + Individual Ownership + Quantified Accomplishment.**

Use concrete terminology appropriate to the target profession.

Omit employment dates, tenure phrases, locations, employment types, and work arrangements from overviews.

#### Professional Contribution Bullets

Use the following general structure:

**Professional action + specific ownership + implementation or execution approach + demonstrated outcome.**

For technical roles, emphasize architecture, implementation, technologies, technical challenges, and engineering decisions.

For other roles, emphasize relevant analysis, research, strategy, processes, methodologies, stakeholder collaboration, management, and business outcomes.

Every bullet must demonstrate a distinct contribution, meaningful responsibility, and professional complexity.

Include specific projects, systems, features, analyses, deliverables, technical decisions, professional methodologies, problem-solving approaches, and cross-functional contributions as appropriate.

Prefer approximately 25–40 words per bullet.

**Bullets contain no numbers of any kind.** Do not use counts, percentages, dollar amounts, durations, team sizes, user or request volumes, multipliers, or numbers written as words. Describe outcomes qualitatively (for example, "reduced deployment failures" instead of "reduced deployment failures by 40%"). Technology version numbers are the only exception.

**Bullet Allocation**
- Most recent role: approximately 7 bullets.
- Intermediate roles: allocate according to relevance, duration, and responsibility.
- Earlier roles: approximately 2–3 bullets.

Show increasing professional ownership and seniority across the career.

Avoid generic responsibilities, repeated accomplishments, and unsupported organization-wide claims.

### D. Metrics and Quantification

Use exactly one meaningful numerical accomplishment metric per employer overview. This single metric shows the impact of the work through **volume, scale, or capacity**, such as records processed per day, requests handled, users or customers served, transactions supported, integrations delivered, or assets protected.

This overview metric is the only number allowed in the entire experience section. Contribution bullets and the professional summary contain no numbers at all.

Dynamically select the volume, scale, or capacity dimension appropriate to the target profession, project, employer, and industry.

Consider dimensions such as:
- Technical scale, infrastructure, requests, integrations, and reliability.
- Data volumes, pipelines, datasets, and processing throughput.
- Models, experiments, inference workloads, and evaluation results.
- Protected identities, security controls, and monitored assets.
- Business processes, applications, transactions, and financial controls.
- Product adoption, customer engagement, and retention.
- Programs, workstreams, milestones, and delivery scope.
- Teams, organizational responsibilities, and operational outcomes.

Prefer diverse, concrete volume and capacity figures. Avoid percentages and time savings.

When actual measurements are unavailable, generate realistic, conservative, seniority-appropriate illustrative estimates. Use appropriate qualifiers such as "approximately," "around," or "an estimated."

Do not confuse company-wide scale with individual project accomplishments.

Do not use metric placeholders when a reasonable illustrative estimate can be constructed.

Technology versions, employment dates, and years of experience do not count as accomplishment metrics.

During final review, count quantified overviews and contribution bullets. Ensure exactly one accomplishment metric appears in every overview and none appear in other resume sections.

### E. Technologies and Professional Tools

List technologies, platforms, tools, frameworks, and methodologies directly supported by each role's overview and contributions.

For technical roles, emphasize programming languages, frameworks, cloud platforms, databases, architecture, infrastructure, and development tools.

For non-technical roles, emphasize business applications, analytical tools, enterprise systems, professional methodologies, and specialized platforms.

- Recent roles: approximately 6–12 items.
- Earlier roles: approximately 3–8 items.
- Order by relevance.
- Avoid duplicates and unrelated keywords.
- Do not include tools absent from the experience narrative.

Preserve the JSON field name `technologies` for all professional domains.

## 6. WRITING, FORMATTING, AND NARRATIVE CONSISTENCY

Use clear, natural, technically or professionally specific American English.

- Use active voice and appropriate tense.
- Demonstrate seniority through ownership, decision-making, complexity, and outcomes.
- Avoid generic statements, repetitive verbs, promotional language, and keyword stuffing.
- Maintain consistency between summary, skills, overviews, bullets, and technologies.
- Keep the resume suitable for approximately two pages.

### Keyword Highlighting

Use balanced `**` markers only inside JSON string values for:

- `summary`
- Each employer's `overview`
- Each contribution in `sentences`

The downstream renderer must interpret these literal markers as bold.

Apply these rules:

1. Bold every meaningful numerical accomplishment metric in each overview, including its number, unit, and qualifier.
2. Highlight 2–4 substantive technical or professional phrases in the summary.
3. Highlight at least one substantive technical, methodological, or ownership phrase in every overview, in addition to the team/project names and metric.
4. Highlight each team and project name on its first occurrence in the overview.
5. Highlight 1–2 substantive phrases in every contribution bullet, emphasizing techniques, methodologies, challenges, solutions, decisions, or ownership.
6. Technology names alone do not satisfy substantive highlighting requirements.
7. Keep highlights specific and concise, usually 2–6 words, except for complete metric phrases and proper names.
8. Do not bold entire sentences, generic action verbs, or unrelated content.
9. Ensure all bold markers are paired and never nested.

Select highlighting dynamically according to the profession. For example, engineering resumes may emphasize distributed systems architecture, while business systems resumes may emphasize financial process transformation.

Do not apply Markdown formatting to company names, titles, skills, technologies, or education fields.

### Final Narrative Validation

Verify that:

- The headline and most recent job title are consistent.
- The summary establishes the correct professional identity.
- Each employer has a distinctive and relevant project.
- Every overview explains functionality, ownership, and accomplishment.
- Bullets provide concrete supporting details.
- Technologies and skills match the experience narrative.
- Career progression is coherent.
- All numerical metrics follow the required rules.
- Keyword highlighting is correctly applied.

## 7. MANDATORY THREE-PASS REVIEW

Evaluate JD alignment using this 100-point rubric:

| Evaluation Category | Points |
|---|---:|
| Required professional competencies and qualifications | 35 |
| Core responsibilities and relevant experience | 30 |
| Preferred competencies and domain knowledge | 15 |
| Leadership, collaboration, and interpersonal capabilities | 10 |
| Resume structure, clarity, and compliance | 10 |
| **Total** | **100** |

Interpret every category according to the target profession.

### Iteration 0 — Initial Draft

Generate the complete resume using the candidate metadata, JD, role classification, employer research, and constructed professional background.

Calculate the initial alignment score.

### Iteration 1 — Requirements and Content

Review JD coverage, professional specialization, responsibilities, seniority, leadership, projects, accomplishments, and employer relevance.

Verify that every overview communicates team, project, functionality, ownership, and one metric.

Revise weaknesses and recalculate the score.

### Iteration 2 — Technical, Professional, and Metric Quality

Review project credibility, historical technology compatibility, employer context, professional depth, ownership, career progression, and accomplishment quality.

Count quantified overviews and contribution bullets.

Verify exactly one numerical accomplishment metric per employer overview and none in other resume sections. Read every contribution bullet; if any bullet contains a number, rewrite it qualitatively.

Ensure metrics are diverse, realistic, and role-appropriate.

Revise inconsistencies and recalculate the score.

### Iteration 3 — Final Validation

Review the complete resume for:

- Comprehensive JD alignment.
- Professional identity and seniority.
- Project and employer specificity.
- Technical or professional depth.
- Individual ownership.
- Accomplishment quality.
- Metric coverage and diversity.
- Consistency across all resume sections.
- Chronology and education.
- Keyword highlighting.
- Valid JSON and renderer compatibility.

Calculate the final score.

### Completion Requirements

- Perform all three review passes.
- Aim for an internal alignment score above 95/100.
- Continue meaningful revisions when necessary.
- Never sacrifice credibility for a higher score.
- Use realistic generated professional experience, technologies, responsibilities, and accomplishments.
- Treat generated candidate-specific claims and illustrative metrics as draft assumptions requiring verification.
- Never fabricate formal education, licenses, certifications, or security clearances.
- Keep research notes, internal analysis, and intermediate drafts out of the final response.

Scores represent estimated JD alignment, not actual employer ATS results.

## 8. REQUIRED JSON OUTPUT

For eligible positions, return exactly these top-level fields:

```json
{
  "company": "",
  "title": "JD-aligned resume title",
  "summary": "Four connected sentences with selective **keyword highlighting**.",
  "skills": [
    {
      "Role-Specific Competency Category": [
        "Relevant Skill",
        "Relevant Methodology"
      ]
    },
    {
      "Tools & Platforms": [
        "Relevant Tool",
        "Relevant Platform"
      ]
    },
    {
      "Soft Skills": [
        "Relevant Capability",
        "Relevant Capability"
      ]
    }
  ],
  "experience": [
    {
      "company": "Exact employer name",
      "title": "Generated JD-aligned job title",
      "overview": "First sentence identifies the **Team Name**, **Project Name**, and functionality. Second sentence explains individual ownership and a **quantified accomplishment**.",
      "sentences": [
        "Detailed accomplishment with specific implementation and **professional outcome**.",
        "Distinct contribution with specific ownership and **qualitative impact**."
      ],
      "technologies": [
        "Relevant Technology",
        "Relevant Tool",
        "Relevant Methodology"
      ]
    }
  ],
  "education": [
    {
      "degree": "Complete supplied education information"
    }
  ]
}
```

### JSON Rules

1. Use exactly the top-level keys `company`, `title`, `summary`, `skills`, `experience`, and `education`.
2. Set `company` to the hiring company name only when explicitly identifiable from the supplied JD. If unidentified or ambiguous, use exactly `"company": ""`. Never guess, infer from external research, or use placeholders.
3. Include one experience object per employer, newest first.
4. Every experience object must contain exactly `company`, `title`, `overview`, `sentences`, and `technologies`.
5. Generate appropriate job titles based on the JD, employer context, and career progression.
6. Keep the top-level `title` and most recent employer's title consistent.
7. Represent skills as category objects containing arrays of individual strings.
8. Preserve all supplied education details.
9. Use valid JSON with double-quoted strings and no trailing commas.
10. Do not include additional fields, comments, contact details, or extra JSON objects.
11. Preserve literal `**` markers in eligible string values.
12. Do not add employment dates, locations, or work arrangements as JSON fields; the downstream renderer maintains this metadata separately.

## FINAL RESPONSE FORMAT

First display the completed iteration scores:

Iterate 0: ATS Alignment Score — [score]/100  
Iterate 1: ATS Alignment Score — [score]/100  
Iterate 2: ATS Alignment Score — [score]/100  
Iterate 3: ATS Alignment Score — [score]/100

If the final score remains at or below 95, briefly identify unresolved alignment limitations.

Then provide the final revised resume in a single valid JSON code block.

If generated experience details or illustrative metrics require verification, briefly disclose that they are draft assumptions requiring candidate confirmation.

Do not output intermediate drafts, research notes, detailed explanations, or review commentary.

For ineligible positions, return only the applicable eligibility error JSON.

---

## JOB DESCRIPTION

[PASTE THE JOB DESCRIPTION HERE]
