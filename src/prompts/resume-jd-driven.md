# MASTER JD-DRIVEN COMPANY RESEARCH & RESUME GENERATION ENGINE — V5.1

## 0. MASTER EXECUTION RULES

### 0.1 Autonomous Execution
Complete the entire workflow in one continuous execution without interruption:

1. Analyze the candidate profile and target Job Description (JD).
2. Check job eligibility.
3. Research the target company (if named).
4. Discover and screen approximately 10 potential employers in parallel.
5. Select the three strongest and most appropriate employers.
6. Deeply verify only the three selected employers.
7. Construct the professional career scenario.
8. Generate one complete resume.
9. Perform all validation checks together.
10. Produce the research report, ATS scores, and final JSON.

**Core Rules:**
- Select three real companies through public research.
- Use actual products, documented features, historically appropriate technologies, and genuine business domains.
- Construct candidate-specific titles, functional teams, responsibilities, project workstreams, and conservative metrics.
- Build a coherent progression across the three employment periods.
- Never place words such as “hypothetical”, “illustrative”, “fictional”, “proposed”, “modeled”, or “draft” inside the resume JSON.
- Include exactly one scenario-context sentence outside the JSON (see Section 11).

Do **not** ask for approval of employer selection, titles, teams, projects, technologies, metrics, or career progression.

Ask questions **only** when an essential input is missing or eligibility cannot be determined.

### 0.2 Research Authority
Public research is the source of truth for company facts. Prioritize in this order:

1. Official product documentation, release notes, engineering blogs, technical documentation, and security advisories.
2. Official company announcements, presentations, public repositories, and technical talks.
3. Reputable technical publications, industry research, and customer case studies.

Never fabricate sources, products, features, projects, technologies, release dates, or announcements.

Clearly distinguish:
- Verified company facts
- Reasonable technical inferences
- Constructed candidate-scenario details

### 0.3 Execution Efficiency
- Screen approximately 10 employers using batched, parallel research.
- Deeply investigate **only** the three selected employers.
- Construct only one complete resume.
- Run all validation checks together in a single pass.
- Generate the final JSON only once.
- Never repeat completed research or regenerate finished sections.

---

## 1. CANDIDATE PROFILE (FIXED)

{{CANDIDATE_PROFILE}}

**Hard Rules:**
- Use exactly three experience entries.
- Select exactly three distinct employers.
- Do not invent additional employment periods, degrees, certifications, licenses, or clearances.
- Express total experience naturally as “X years of experience”.

---

## 2. JOB ELIGIBILITY & JD ANALYSIS

### 2.1 Eligibility Check
Reject the position and return only an error JSON if:
- Mandatory security clearance is required → `{"error":"The position requires security clearance."}`
- Mandatory onsite or hybrid work with no fully remote option → `{"error":"The position requires onsite or hybrid work without a fully remote option."}`

Accept fully remote roles, unspecified arrangements, occasional travel, and preferred (non-mandatory) clearance.

### 2.2 Target Company & JD Analysis
- Extract the target hiring company name exclusively from the current JD and assign it to the top-level `company` field in the final JSON. If the company cannot be reliably identified from the JD, use `""`. Never substitute a previous employer, selected employer, or company from an earlier JD.
- Research business model, products, customers, relevant product lines, engineering environment, technologies, and challenges.
- If the company is not named, analyze the JD independently.
- Create an internal competency map linking JD requirements to products, features, technologies, and responsibilities.
- Prioritize mandatory qualifications and core responsibilities.

---

## 3. EMPLOYER DISCOVERY & SCREENING

Discover and screen approximately **10 real companies** using three categories:
- **A. Direct Competitors**
- **B. Product & Industry Adjacent**
- **C. Technology & Architecture Aligned**

**Important:** Avoid very large and overly famous companies (e.g. Google, Amazon, Meta, Microsoft, Apple, Netflix, Uber, Airbnb, Stripe, etc.) unless there is no stronger alternative. Prefer solid mid-sized or lesser-known companies that still have clear public product and technical documentation.

Technology similarity alone is insufficient. Every candidate must show meaningful professional relevance to the JD.

Perform lightweight parallel screening. Rank all companies carefully and select the **three most appropriate** employers that together form the strongest career progression.

---

## 4. DEEP VERIFICATION (Only the Selected Three)

For each selected employer, deeply research:
- Exact official product names
- Public project / initiative names
- Exact feature, module, API, and workflow names
- Product functionality and intended users
- Engineering challenges and integrations
- Publicly documented teams and architecture
- Technologies and historical availability

**Name Classification (Strict):**
1. Official product name  
2. Public project name  
3. Official feature name  
4. Public team name  
5. Constructed functional team (only when no public team exists)

Never invent official internal project or team names.

Verify historical compatibility: employer, product, features, and technologies must have existed during the assigned employment period.

**Location Rules:** Use only “City, ST”. Prefer office during the period → US headquarters → empty string.

---

## 5. CAREER PROGRESSION RULES

Build one coordinated three-stage career portfolio:

- **Earliest Employer:** Foundational skills and real production systems  
- **Middle Employer:** Specialization + increased ownership  
- **Most Recent Employer:** Strongest JD alignment + senior-level ownership  

The most recent job title must closely match the target JD.

---

## 6. RESEARCH REPORT REQUIREMENTS

Present research findings **before** the resume. Include:

1. Target company and JD analysis  
2. Employer Discovery Table (all ~10 companies)  
3. Detailed findings for the three selected employers  
4. Career progression explanation  
5. Research-to-Resume Traceability Table  
6. Metric Plan  
7. Supporting citations and source links  

**Traceability Mandatory Rules:**
- Exact researched product name must appear in the corresponding overview.
- At least two contribution bullets per employer must explicitly reference researched products, projects, or features.
- The correct team name must appear in every overview.

---

## 7. EXPERIENCE CONSTRUCTION

### Overview (exactly two sentences, ~35–40 words each)
Must contain:
- Exact team name
- **Exact official product or project name** (do not replace it with a generic description of the type of project)
- Feature / capability area
- Intended users
- Candidate ownership
- **Exactly one numerical accomplishment metric** (this is the only place a metric is allowed)

Write the overview in normal professional resume language.

### Contribution Bullets
- Most Recent: ~7 bullets  
- Middle: ~4–5 bullets  
- Earliest: ~2–3 bullets  
- Each bullet: 25–40 words  

**Critical Bullet Writing Rules:**
- Bullets must focus on **featural implementation** — clearly explain what was designed, built, improved, or delivered in the actual product feature or project.
- Do **not** write bullets that primarily list or explain the tech stack.
- Write bullets as normal professional resume statements using strong action verbs (Designed, Implemented, Built, Developed, Improved, etc.) in past tense.
- **Never** start bullets with words such as “Describe”, “Document”, “Explain”, “Detail”, or similar instructional language.
- At least two bullets per employer must explicitly name the researched product, project, or feature.
- **Do not put any metrics in the bullets.**

---

## 8. RESUME CONTENT RULES

**Professional Summary:** Exactly four connected sentences (60–80 words). No metrics. Natural and flowing professional tone.

**Skills:** 6–8 logical categories dynamically derived from the JD. Soft Skills must be the final category (max 5–6 items).

**Technologies count targets:**
- Most Recent: 6–12  
- Middle: 5–10  
- Earliest: 3–8  

**Job Titles (Strict Rule):**
- The `title` field must contain **only** the pure job title (e.g. `"Senior Software Engineer"`).
- Do **not** include dates, employment type, work arrangement, or any other information.

**Company Field (Strict Rule):**
- The `company` field must contain **only** the real company name (e.g. `"Cognigy"`).
- Never include notes, placeholders, verification text, or research comments.

**Writing Style Requirements:**
- Natural American professional English
- Active voice and past tense in experience
- Smooth, readable sentence flow
- Direct ownership
- Specific and concrete language

---

## 9. METRICS & HIGHLIGHTING

**Metrics Rules (Strict):**
- Exactly **one metric per employer**, placed **only in the overview**.
- **Do not place any metrics in the contribution bullets.**
- Metrics must be conservative, candidate-level, and tied to specific feature scope.
- Prefer absolute numbers over percentages.

**Keyword Highlighting (use literal `**` markers only):**
- Summary: 2–4 substantive phrases  
- Each overview: Bold team name + product name + ownership phrase + the single metric  
- Every contribution bullet: 1–2 substantive phrases focused on featural implementation  

---

## 10. VALIDATION & ATS SCORING

Run all four validation perspectives together.

**Report four ATS scores:**
- Iteration 0: Initial JD alignment  
- Iteration 1: Requirements and content alignment  
- Iteration 2: Technical, professional, and metric quality  
- Iteration 3: Final overall alignment  

Aim for >95/100 when genuinely supported.

---

## 11. FINAL OUTPUT FORMAT (STRICT)

**Output Order:**

**A. Research Findings**

**B. ATS Alignment Scores**  
- Iteration 0: ATS Alignment Score — X/100  
- Iteration 1: ATS Alignment Score — X/100  
- Iteration 2: ATS Alignment Score — X/100  
- Iteration 3: ATS Alignment Score — X/100  

**C. Career-Scenario Context**  
“The selected employers and candidate-specific experience below form a constructed career scenario; public research supports the company and product context, not the candidate’s personal employment history.”

**D. Final Resume** (valid JSON only)

**Strict JSON Schema Rule:**
- Follow the provided JSON structure exactly. Preserve all existing keys, key order, nesting, and data types. Do not add, remove, rename, or restructure any keys, except for dynamic skill category names within the existing `skills` structure.
- The top-level `company` and `title` fields represent the target hiring company and target job title from the current JD, not the candidate's employment history.

```json
{
  "company": "",
  "title": "",
  "summary": "",
  "skills": [
    {
      "Category": ["Skill 1", "Skill 2"]
    }
  ],
  "experience": [
    {
      "company": "",
      "title": "",
      "location": "",
      "overview": "",
      "sentences": [],
      "technologies": []
    }
  ],
  "education": [
    {
      "degree": ""
    }
  ]
}
```
