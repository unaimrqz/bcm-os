"""Permite ejecutar el paquete con `python3 -m pipelines.pdf_ingestor`."""

from .ingest import main

if __name__ == "__main__":
    raise SystemExit(main())
