# CollabSpace Secure

**A unified workspace for real-time collaboration, project management, and verifiable file integrity.**

**Live Application:** [https://collabspace-s1t2.onrender.com/](https://collabspace-s1t2.onrender.com/)

## Overview

CollabSpace Secure integrates project management, team communication, and secure file sharing into a single web application. Teams organize tasks, monitor progress, exchange messages, and conduct audio and video calls within private workspaces.

The platform strengthens data integrity and accountability through authenticated file verification, version history, tamper-evident audit logs, and verified backup recovery. It uses MongoDB Atlas for cloud-based data persistence and combines secure authentication with server-side access controls to protect workspace resources.

## Key Features

| Feature | Description |
| --- | --- |
| Personal Dashboard | Displays project involvement, individual performance, pending tasks, deadlines, and membership requests. |
| Project Management | Creates private workspaces, manages membership requests, and supports project completion, termination, and reopening. |
| Task Management | Assigns responsibilities, sets deadlines, organizes tasks through a Kanban board, and tracks individual and team progress. |
| Real-Time Collaboration | Supports instant messaging, online presence, and direct or group audio and video calls. |
| Secure Authentication | Supports Google OAuth, email verification through Gmail API, password hashing, authenticator-based MFA, and recovery codes. |
| Access Control | Enforces workspace membership and role-based permissions through server-side authorization. |
| File Integrity | Uses SHA-256 and HMAC-SHA-256 to detect unauthorized file modifications and block downloads that fail integrity verification. |
| Version History and Recovery | Maintains file versions, creates verified backup snapshots, and restores verified content without overwriting historical versions. |
| Security Audit Trail | Records security-related activities, verification results, and denied requests through a tamper-evident audit chain. |
| Cloud Data Persistence | Stores user accounts, workspaces, tasks, messages, membership requests, and security metadata in MongoDB Atlas. |

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, Vite, CSS, Lucide React |
| Backend | Node.js, Express, REST API |
| Database | MongoDB Atlas, MongoDB Node.js Driver |
| Real-Time Communication | Socket.IO |
| Audio and Video Communication | WebRTC, STUN, TURN |
| Authentication | Google OAuth 2.0, OpenID Connect, PKCE, scrypt, TOTP MFA |
| Email Verification | Gmail API, OAuth 2.0 |
| Security | SHA-256, HMAC-SHA-256, AES-256-GCM, server-side authorization |
| File Processing | Multer |
| File Storage | Filesystem-backed file versions and backup snapshots |
| Testing | Node.js Test Runner, Socket.IO Client, Playwright |
| Deployment | Render Web Service |

## System Architecture

```mermaid
flowchart TD
    A[Browser / React] <-->|REST and Socket.IO| B[Node.js / Express]
    A <-->|WebRTC| C[Team Members]
    C <-.-> T[STUN / TURN Services]

    B --> D[Authentication and Authorization]
    B --> E[Project and Task Management]
    B --> F[File Integrity and Audit]

    D --> G[(MongoDB Atlas)]
    E --> G
    F --> G

    D --> H[Google OAuth]
    D --> I[Gmail API]
    F --> J[File Versions and Backup Snapshots]
```

## Security and Authentication

CollabSpace Secure implements the following security controls:

- Google OAuth 2.0 for verified Google account authentication.
- Six-digit email verification codes for manual account registration.
- scrypt password hashing for email and password accounts.
- Time-based one-time passwords (TOTP) and one-time recovery codes for multi-factor authentication.
- AES-256-GCM encryption for stored authenticator secrets.
- Server-side role-based authorization and workspace access restrictions.
- SHA-256 file hashing and HMAC-SHA-256 authenticated integrity records.
- Tamper-evident audit logging and verified backup recovery.

The application never retrieves or stores users' Google passwords.

## Getting Started

### Prerequisites

- Node.js 22.13 or newer (Node.js 24 recommended)
- npm and Git
- MongoDB Atlas account and connection string
- Configured Google OAuth credentials
- Configured Gmail API credentials for email verification

### Installation

Clone the repository and install the dependencies:

```bash
git clone https://github.com/Lady-Antonia-Tugahan/CollabSpace.git
cd CollabSpace
npm ci
cp .env.example .env
```

Configure the environment variables in the private `.env` file, then build and start the application:

```bash
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Environment Configuration

| Environment Variable | Purpose |
| --- | --- |
| `APP_URL` | Defines the application origin. |
| `MONGODB_URI` | Connects the application to MongoDB Atlas. |
| `MONGODB_DB` | Specifies the application database. |
| `GOOGLE_CLIENT_ID` | Google sign-in client identifier. |
| `GOOGLE_CLIENT_SECRET` | Google sign-in client secret. |
| `EMAIL_PROVIDER` | Sets the email verification provider to `gmail`. |
| `EMAIL_FROM` | Specifies the authorized email sender. |
| `GMAIL_CLIENT_ID` | Gmail API OAuth client identifier. |
| `GMAIL_CLIENT_SECRET` | Gmail API OAuth client secret. |
| `GMAIL_REFRESH_TOKEN` | Authorizes continued Gmail API access for email delivery. |
| `INTEGRITY_KEY` | Protects authenticated file metadata and audit records using a 64-character hexadecimal key. |
| `AUTH_KEY` | Protects authentication and MFA records using a Base64-encoded 32-byte key. |
| `DATA_DIR` | Defines the filesystem storage directory for file versions, backups, and local data. |
| `DEMO_MODE` | Enables controlled integrity testing locally. Keep disabled in production. |

Configure TURN server credentials when relay services are required for WebRTC connections.

Keep environment variables and security keys private. Preserve the original `INTEGRITY_KEY` and `AUTH_KEY` across redeployments to maintain access to existing protected records.

### Configuration Guides

- [Google OAuth Setup](GOOGLE_OAUTH_SETUP.md)
- [Email and MFA Setup](EMAIL_AND_MFA_SETUP.md)

## Testing

Run the automated test suite:

```bash
npm test
```

Build the application and execute the full verification suite:

```bash
npm run check
```

Tests cover authentication, authorization, workspace lifecycle, real-time signaling, file integrity, tamper detection, audit verification, backup recovery, and dashboard rendering.

Refer to the [Testing Guide](TESTING.md) for testing procedures, security control verification, and supporting evidence.

## Deployment

CollabSpace Secure runs on Render with MongoDB Atlas as its cloud database.

| Setting | Value |
| --- | --- |
| Hosting Platform | Render |
| Service Type | Web Service |
| Branch | `main` |
| Runtime | Node.js |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check | `/api/health` |
| Database | MongoDB Atlas |
| Email Verification | Gmail API |

Configure authentication credentials, database access, TURN settings, and persistent security keys through Render's private environment settings.

Use HTTPS and keep `DEMO_MODE=false` in production.

MongoDB Atlas preserves application records across server restarts and redeployments. Actual uploaded file contents, historical file versions, and backup snapshots require persistent filesystem storage.

For durable file storage on Render, attach a persistent disk at `/var/data` and set `DATA_DIR=/var/data`.

## Security Considerations

CollabSpace verifies file integrity during protected operations and explicit integrity scans. The reliability of its authenticated security records depends on protecting and retaining the original server-side security keys.

Free Render instances use temporary filesystem storage. While MongoDB Atlas retains database records, uploaded files and filesystem-backed backups may disappear after restarts or redeployments without persistent storage.

The application does not provide continuous intrusion monitoring, application-level file encryption at rest, malware scanning, or independent disaster recovery.

Keep credentials, environment files, authentication keys, and application data private. Maintain secure backups of the database, file storage, and corresponding security keys.
