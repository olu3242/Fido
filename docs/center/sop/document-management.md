---
id: sop/document-management
title: Document management
summary: Upload, version, share and retain documents with digests, holds and access checks.
owner: Responsible lawyer
version: main @ fd57833
last_reviewed: 2026-12-14
visibility: staff
roles: []
status: draft
order: 5
sources: [src/storage/blob.ts, src/workflow/ops.ts, src/http/multipart.ts, docs/RUNBOOK.md]
related: [sop/client-portal-operations, guides/paralegal]
revisions:
  - 2026-12-14 · r1 · First draft from the repository; procedure not yet approved by its owner
---
## Purpose
Keep every document revision intact, private and traceable.

## Trigger
A new document, a new version, a client file accepted into the matter, or retention review.

## Prerequisites
- Access to the matter (and its wall, if restricted).

## Steps
1. **Upload a document or a new version** on the matter. Files are stored encrypted with a SHA-256 digest per revision.
2. Record dates found in documents as candidate deadlines for a lawyer to confirm.
3. Share a specific revision with the client through the portal only when needed; the client sees that exact revision.
4. Set **Legal hold** when litigation or investigation requires it; purge is refused under hold or before the retention date.

## Authorization
Anyone on the matter may upload; downloads are checked against access and recorded.

## Evidence
`document.revision_added` and download events on the timeline.

## Exceptions
- No malware scanning is built; accepting a client file is a deliberate human step.

## Escalation
Suspected tampering: compare the stored digest; follow *Incident management*.
