# Production database backups

The production PostgreSQL server runs in a Docker container on the Lightsail
instance (see `AGENTS.md` for how to reach it safely). Every database — including
the shop database — is dumped daily to S3, replicated to a second region,
encrypted with a customer-managed KMS key, and checked monthly by a restore
drill.

No account IDs, ARNs, host addresses, or credentials are recorded here; find
those on the instance or in the AWS console.

## Schedule

On the instance, the `admin` crontab runs:

| When         | Command                          | Purpose               |
| ------------ | -------------------------------- | --------------------- |
| `20 1 * * *` | `/home/admin/pg-backup.sh`       | daily backup          |
| `0 3 1 * *`  | `/home/admin/pg-restore-test.sh` | monthly restore drill |

## Backup

`pg-backup.sh`:

1. `pg_dumpall` from the `pitva-postgres` container (all databases and roles).
2. gzips to `/home/admin/backups/pitva-pgdumpall-<date>.sql.gz` (14-day local
   rotation).
3. uploads to `s3://klapi-db-backup/backups/`.
4. publishes a success message to the SNS info topic; on any failure it
   publishes to the SNS error topic.

Both SNS topics fan out to the Telegram notifier Lambda; the error topic also
sends email.

## Storage

- **Bucket `klapi-db-backup`** (`eu-north-1`): SSE-KMS (`alias/klapi-db-backup`),
  versioning enabled, lifecycle on `backups/` — 90 days current, 30 days
  noncurrent.
- **Replica `klapi-db-backup-replica`** (`eu-west-1`): SSE-KMS
  (`alias/klapi-db-backup-replica`), same lifecycle. Cross-region replication
  re-encrypts with the replica key and replicates delete markers.
- Replication applies only to objects written after it was configured; older
  objects are not backfilled automatically.

## Restore drill

`pg-restore-test.sh` (monthly): downloads the latest dump, checks it with
`gzip -t`, restores it into a **throwaway** `postgres:16-alpine` container —
never the live one — verifies the shop database exists and a table has rows,
then removes the container. Failures alert via the error topic.

## Restoring by hand

Never restore a full `pg_dumpall` into the live server: it would overwrite the
existing databases. Restore into a scratch container instead:

```sh
aws s3 cp s3://klapi-db-backup/backups/pitva-pgdumpall-<date>.sql.gz /tmp/
sudo docker run -d --name restore-test \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_PASSWORD=restore postgres:16-alpine
gunzip -c /tmp/pitva-pgdumpall-<date>.sql.gz | \
  sudo docker exec -i restore-test psql -U postgres -d postgres
sudo docker rm -f restore-test
```
