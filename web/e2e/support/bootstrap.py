"""Idempotent E2E infrastructure bootstrap: Postgres DB + versioned MinIO bucket."""

from __future__ import annotations

import os
import re
from urllib.parse import urlparse

import boto3
import psycopg
from botocore.config import Config
from botocore.exceptions import ClientError

SAFE_DB_NAME = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
SAFE_BUCKET_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")


def main() -> None:
    db_url = os.environ["FORTE_DATABASE_URL"]
    parsed = urlparse(db_url.replace("postgresql+psycopg://", "postgresql://", 1))
    db_name = parsed.path.lstrip("/")
    if not SAFE_DB_NAME.match(db_name):
        raise ValueError(f"Unsafe E2E database name: {db_name!r}")

    admin_url = parsed._replace(path="/postgres").geturl()
    with psycopg.connect(admin_url, autocommit=True) as conn:
        exists = conn.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s",
            (db_name,),
        ).fetchone()
        if not exists:
            conn.execute(f'CREATE DATABASE "{db_name}"')

    bucket = os.environ["FORTE_S3_BUCKET"]
    if not SAFE_BUCKET_NAME.match(bucket):
        raise ValueError(f"Unsafe E2E S3 bucket name: {bucket!r}")

    s3 = boto3.client(
        "s3",
        endpoint_url=os.environ["FORTE_S3_ENDPOINT"],
        aws_access_key_id=os.environ["FORTE_S3_ACCESS_KEY"],
        aws_secret_access_key=os.environ["FORTE_S3_SECRET_KEY"],
        region_name=os.environ["FORTE_S3_REGION"],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )
    try:
        s3.head_bucket(Bucket=bucket)
    except ClientError:
        s3.create_bucket(Bucket=bucket)
    s3.put_bucket_versioning(
        Bucket=bucket,
        VersioningConfiguration={"Status": "Enabled"},
    )


if __name__ == "__main__":
    main()
