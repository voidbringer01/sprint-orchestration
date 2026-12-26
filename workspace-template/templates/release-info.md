# RELEASE INFO (one per ticket)

Every commit names its ticket. If your team requires release information, use this template to prepare a tracker
comment starting with `RELEASE INFO:`. The optional post-completion task runs after Done.

Copy the block below and fill in what applies. Write **none** for a line that doesn't apply (don't delete it), so
the reader knows it was considered. **Never put a secret value in it**: name where the secret lives and where the
value comes from.

```text
RELEASE INFO:
- Config/ENV: …            (service, name, default, in which config / deployment file)
- Secrets: …               (secret path and key, and where the value comes from — never the value)
- DB/seed: …               (migrations, seed or reference data)
- Runtime data: …          (scripts, data that must exist before or after the deploy)
- Index/data formats: …
- Order/dependencies: …    (which service first, library or API versions)
- Manual steps + check: …
- Environments: …
- Rollback: …
```

## What each line covers

- **Config / ENV**: every new or changed property or environment variable, the service that reads it, its default,
  and whether it must be set per environment. Name every place it must be set when a service has more than one.
- **Secrets**: the secret's path and key and where the value comes from. Never the value.
- **DB / seed**: schema migrations, repeatable seed files, reference data the change needs.
- **Runtime data**: anything that must exist in a running system (scripts to run, records to create).
- **Index / data formats**: search mappings, message or file formats that change; reindex or migration needed.
- **Order / dependencies**: deploy order between services, library, API or event versions consumers need.
- **Manual steps + check**: what someone does by hand, and how they see it worked.
- **Environments**: where it has been verified, where it still has to go.
- **Rollback**: how to undo it, and what cannot be undone.
