# Contributing

Contributions, bug reports, and feature requests are welcome!

## Development Setup

1. **Backend**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn backend.main:app --reload --port 8790
   ```

2. **Frontend**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Code Quality & Checks

Before opening a Pull Request, ensure:
- Backend tests pass: `pytest`
- Frontend TypeScript check and Vite production build succeed:
  ```bash
  cd frontend && npm run build
  ```
- No secrets, `.env` files, database files (`data/`), or personal tokens are included in the diff.

## Pull Request Process

1. Create a feature branch from `main` (`feat/...` or `fix/...`).
2. Keep commits focused and descriptive.
3. Fill out the Pull Request template with testing details.
