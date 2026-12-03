# cookt on the Mac

- Live app: Docker container on 127.0.0.1:8088. Recipes live in the Docker volume `cookt-data`.
- Development: `scripts/dev.sh` (8089) and `cd frontend && npm run dev` (5180). Uses the copy in `data/`.
- Deploy: run the tests, then `scripts/demo.sh deploy`.
- Settings: ports in `deploy/ports.env` (tracked, the only place they are set; a test checks the
  copies Compose, the backend and Vite need). Machine-only values in `.env` (ignored), e.g.
  `COOKT_TZ=Region/City` for the container clock and the 03:40 backup; without it, UTC.
- Backups: nightly in `~/cookt-backups`, restore-tested, 14 kept. A failure shows as `unhealthy`
  in `scripts/demo.sh status` and in `docker compose logs backup`. It does not send a notification yet.

## Decisions
- Volume, not a shared folder: SQLite WAL needs shared memory and locks on one kernel.
- Development has its own port and data, because the Vite proxy used to point at the live app.
- A stopped model server fails after one retry. A busy one (503) keeps the long retry.
- Search ignores vectors made by a different model. After a model change, run
  `python -m cookt.enrich backfill --steps embedding`.

## Models: candidates, not yet measured here
- Text and vision: Qwen3.8-27B 4-bit (MLX, already on disk). Compare with Qwen3.8-Flash-Next for text.
- Search: Qwen3-Embedding-4B Q8 GGUF (4.3 GB, not downloaded).
