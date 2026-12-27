# AI Usage and Development Log

This project was developed with assistance from ChatGPT as a coding mentor and code-generation assistant.

## Where AI assistance was used

- Planning the backend architecture and implementation stages.
- Generating and explaining Express routes, PostgreSQL schemas and transactions.
- Designing authentication, idempotency, signed payment validation and replay protection.
- Implementing PostGIS-based rider selection, dispatch jobs, atomic assignment and SSE tracking.
- Integrating Gemini for database-grounded order support and delay classification.
- Drafting test scripts, debugging guidance and project documentation.

## My development and verification process

I followed the implementation step by step in VS Code, configured the development environment and PostgreSQL database, created and integrated source files, executed local tests, reviewed outputs and committed tested changes to GitHub.

The local payment, rider location, nearest-rider search, dispatch, tracking and support tests passed during development. I also opened Swagger UI and verified the health endpoint returned HTTP 200.

## AI in the application

The application uses the Gemini API for order support. It retrieves authorized order facts from PostgreSQL through a tool call and returns an answer and delay category. The application does not send customer names, contact details or exact coordinates to Gemini.

## Limitations

AI-generated code is not a substitute for testing and human review. The project has locally verified functional flows, and deployment and final integration checks are separate steps. No claim is made that the system is production-ready or that a high-load benchmark has passed unless measured.