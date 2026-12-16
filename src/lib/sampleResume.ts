export const SAMPLE_RESUME_LABEL = 'priya-nair-sample.txt';

export const SAMPLE_RESUME_TEXT = `PRIYA NAIR
Senior Full-Stack Engineer
Austin, TX | priya.nair@example.com | (512) 555-0184 | github.com/priyanair | linkedin.com/in/priyanair

SUMMARY
Full-stack engineer with 7 years of experience designing high-throughput web applications, REST/GraphQL APIs, and PostgreSQL data pipelines for B2B financial and logistics platforms. Focused on maintainable TypeScript architectures, observability, and reducing query latency.

EXPERIENCE

Senior Software Engineer — Redbridge Freight, Austin, TX
March 2022 – Present
- Architected a shipment exception triage portal in React, TypeScript, and Node.js used daily by 140 operations coordinators, cutting average resolution time from 42 minutes to 19 minutes.
- Rebuilt invoice reconciliation batch workers on PostgreSQL and Redis queues, lowering P95 processing latency by 61% and eliminating duplicate webhook charges.
- Mentored 4 mid-level engineers through bi-weekly design reviews and established automated Playwright smoke checks in GitHub Actions.

Software Engineer — Harborline Billing, Austin, TX
June 2019 – February 2022
- Built multi-currency subscription checkout APIs using Python (FastAPI) and PostgreSQL, processing $18M in annual recurring volume.
- Migrated legacy reporting views to React and TanStack Table with streaming CSV exports for enterprise finance teams.
- Containerized 9 internal microservices with Docker and Terraform on AWS ECS, reducing staging deploy times from 28 minutes to 6 minutes.

Junior Web Developer — Cedar Street Digital, Dallas, TX
January 2018 – May 2019
- Developed responsive marketing and customer portal interfaces using JavaScript, HTML5, CSS3, and Node.js.
- Integrated third-party CRM webhooks and automated nightly schema backups in AWS RDS.

SKILLS
Languages & Frameworks: TypeScript (5 yrs), JavaScript (7 yrs), Python (4 yrs), React (6 yrs), Node.js (6 yrs), FastAPI, SQL
Data & Cloud: PostgreSQL (6 yrs), Redis, AWS (ECS, RDS, S3), Docker, Terraform, GraphQL, REST APIs
Tools & Testing: GitHub Actions, Playwright, Jest, Datadog, Git
Domain & Practices: B2B SaaS, Billing Systems, Logistics, System Design, Technical Mentoring

EDUCATION
Bachelor of Science in Computer Science — University of Texas at Dallas (2017)

CERTIFICATIONS
AWS Certified Developer – Associate

LANGUAGES
English, Hindi, Malayalam
`;

export const SAMPLE_RESUMES = {
  en: {
    label: SAMPLE_RESUME_LABEL,
    text: SAMPLE_RESUME_TEXT,
  },
  es: {
    label: 'carlos-mendoza-cv-es.txt',
    text: `CARLOS MENDOZA
Ingeniero de Datos Senior
Madrid, España | carlos.mendoza@example.com | +34 612 555 190 | linkedin.com/in/carlosmendoza

RESUMEN PROFESIONAL
Ingeniero de datos con 6 años de experiencia diseñando plataformas analíticas en la nube, canalizaciones ETL y modelos dimensionales para empresas de comercio electrónico y banca digital. Enfocado en calidad de datos, automatización y reducción de costes de consulta.

EXPERIENCIA

Ingeniero de Datos Senior — Solís Comercio, Madrid, España
Abril 2023 – Presente
- Diseñé una arquitectura de datos en Snowflake y dbt utilizada por 45 analistas de negocio, reduciendo el tiempo de actualización de paneles diarios de 3 horas a 22 minutos.
- Automaticé pruebas de integridad y linaje de datos con Python y Apache Airflow, disminuyendo los incidentes de informes en un 74%.
- Mentoricé a 3 ingenieros junior y estandaricé las revisiones de código SQL en GitHub.

Ingeniero de Datos — Banco Nexo Digital, Madrid, España
Enero 2021 – Marzo 2023
- Construí procesos de ingesta en tiempo casi real con Apache Kafka y AWS Glue para transacciones con tarjeta.
- Optimicé consultas críticas en PostgreSQL, reduciendo el gasto mensual de infraestructura en un 32%.

HABILIDADES
Lenguajes: Python (6 años), SQL (6 años), Bash
Tecnologías: Snowflake, dbt, Apache Airflow, Apache Kafka, PostgreSQL, AWS
Herramientas: Docker, GitHub, Terraform, Looker
Dominio y Habilidades Blandas: Comercio Electrónico, Banca Digital, Calidad de Datos, Mentoría

EDUCACIÓN
Grado en Ingeniería Informática — Universidad Politécnica de Madrid (2020)

CERTIFICACIONES
SnowPro Core Certification

IDIOMAS
Español, Inglés
`,
  },
  fr: {
    label: 'camille-laurent-cv-fr.txt',
    text: `CAMILLE LAURENT
Cheffe de Produit Senior
Lyon, France | camille.laurent@example.com | +33 6 44 55 12 88 | linkedin.com/in/camillelaurent

PROFIL
Cheffe de produit avec 5 ans d'expérience dans la conception et le lancement de solutions SaaS B2B pour la santé numérique et la gestion des ressources humaines. Spécialisée en recherche utilisateur, priorisation de feuille de route et suivi d'indicateurs clés.

EXPÉRIENCE

Cheffe de Produit Senior — Clairval Santé, Lyon, France
Septembre 2023 – Présent
- Piloté le lancement d'un portail de prise de rendez-vous adopté par 320 cliniques, augmentant le taux de complétion des dossiers patients de 28%.
- Animé les entretiens utilisateurs trimestriels et collaboré étroitement avec une équipe de 8 développeurs et 2 designers produit.
- Mis en place le suivi analytique des parcours clés avec Amplitude et SQL afin de guider les décisions trimestrielles.

Cheffe de Produit — Atelier RH, Paris, France
Juin 2021 – Août 2023
- Géré la feuille de route du module d'intégration des nouveaux employés pour plus de 180 entreprises clientes.
- Réduit de 40% le temps moyen de configuration initiale grâce à des modèles guidés et des tests d'utilisabilité.

COMPÉTENCES
Produit et Domaine: SaaS B2B, Santé Numérique, Gestion de Produit, Recherche Utilisateur, Feuille de Route
Outils: Figma, Jira, Linear, Notion, Amplitude
Technique: SQL (3 ans), Analyse de Données
Savoir-être: Leadership, Communication, Facilitation

FORMATION
Master en Management de l'Innovation — emlyon business school (2021)

CERTIFICATIONS
Product Management Certification — Reforge

LANGUES
Français, Anglais, Espagnol
`,
  },
} as const;

