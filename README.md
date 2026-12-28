# CollabSpace Secure

**A unified workspace for real-time collaboration, project management, and verifiable file integrity.**

**Live Application:** [https://collabspace-s1t2.onrender.com/](https://collabspace-s1t2.onrender.com/)

## Overview

CollabSpace Secure brings project coordination, team communication, and protected file sharing into one web application. Teams manage tasks, track progress, exchange messages, and conduct audio or video calls within private workspaces.

The platform strengthens accountability and data integrity by verifying uploaded files against authenticated baselines, blocking downloads when integrity checks fail, retaining version history, and supporting recovery from verified backups. This helps teams detect unexpected file changes and maintain reliable shared records.

## Key Features

| Feature | Description |
| --- | --- |
| Personal Dashboard | Tracks project status, individual task progress, upcoming deadlines, and pending membership requests. |
| Project Management | Creates private workspaces, manages join requests and team membership, and supports project completion, termination, and reopening. |
| Task Management | Assigns responsibilities, sets deadlines, organizes tasks through a Kanban board, and tracks individual and team progress. |
| Real-Time Collaboration | Supports instant messaging, online presence, and direct or group audio/video calls. |
| Secure Authentication | Supports Google OAuth sign-in, verified email registration, password hashing, authenticator-based MFA, and recovery codes. |
| Access Control | Enforces workspace membership and role-based permissions on the server, with owner-restricted security and recovery operations. |
| File Integrity | Uses SHA-256 content hashes and HMAC-SHA-256 authenticated metadata to detect unexpected modifications and deny compromised downloads. |
| Version History and Recovery | Retains file versions, creates verified snapshots, and restores verified content without overwriting historical versions. |
| Security Audit Trail | Records security-relevant actions, verification results, and denied requests in a tamper-evident audit chain. |

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, Vite, CSS, Lucide React |
| Backend | Node.js, Express, REST API |
| Real-Time Communication | Socket.IO |
| Audio and Video | WebRTC, STUN, optional TURN |
| Data Persistence | Local JSON storage or optional MongoDB; filesystem-backed file versions and snapshots |
| Authentication | Google OAuth 2.0, OpenID Connect, PKCE, scrypt, TOTP MFA |
| Security | SHA-256, HMAC-SHA-256, authenticated audit logs, server-side authorization |
| File Processing | Multer |
| Testing | Node.js Test Runner, Socket.IO Client, Playwright |
| Deployment | Render Web Service |

## System Architecture

```mermaid
flowchart LR
    A[Browser / React] <-->|REST and Socket.IO| B[Node.js / Express]
    A <-->|WebRTC| C[Team Members]
    B --> D[Authentication and Authorization]
    B --> E[Project and Task Management]
    B --> F[File Integrity and Audit]
    D --> G[(JSON or MongoDB)]
    E --> G
    F --> G
    F --> H[File Versions and Backup Snapshots]
    D -.-> I[Google OAuth]
```

## Getting Started

### Prerequisites

- Node.js 22.13 or newer (Node.js 24 recommended)
- npm and Git
- A configured Google OAuth client or supported email sender for account registration

### Installation

Clone the repository and install the dependencies:

```bash
git clone https://github.com/Lady-Antonia-Tugahan/CollabSpace.git
cd CollabSpace
npm ci
cp .env.example .env
```

Configure the required authentication provider in the private `.env` file, then build and start the application:

```bash
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Configuration

| Environment Variable | Purpose |
| --- | --- |
| `APP_URL` | Defines the application origin. |
| `GOOGLE_CLIENT_ID` | Google OAuth client identifier. |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret. |
| `EMAIL_PROVIDER`, `EMAIL_FROM` | Configure the email verification provider. |
| `MONGODB_URI`, `MONGODB_DB` | Optional MongoDB connection and database name. |
| `DATA_DIR` | Storage directory for application data, file versions, snapshots, and keys. |
| `DEMO_MODE` | Enables the controlled integrity lab locally when set to `true`. Keep disabled in production. |

For authentication configuration, refer to:

- [Google OAuth Setup](GOOGLE_OAUTH_SETUP.md)
- [Email and MFA Setup](EMAIL_AND_MFA_SETUP.md)

## Testing

Run the automated test suite:

```bash
npm test
```

Build the application and execute the full automated test suite:

```bash
npm run check
```

Tests cover authentication, authorization, workspace lifecycle, real-time signaling, file integrity, tamper detection, audit verification, backup recovery, and dashboard rendering.

For detailed testing procedures and security control verification, refer to the [Testing Guide](TESTING.md).

## Deployment

CollabSpace Secure is hosted on Render as a Node.js Web Service.

**Access the deployed application:**  
[https://collabspace-s1t2.onrender.com/](https://collabspace-s1t2.onrender.com/)

To deploy a separate instance, use the following configuration:

| Setting | Value |
| --- | --- |
| Hosting Platform | Render |
| Service Type | Web Service |
| Branch | `main` |
| Runtime | Node.js |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check | `/api/health` |

Configure authentication credentials through Render's environment settings, use HTTPS, and keep `DEMO_MODE=false` in production.

For durable workspace storage, attach a persistent disk at `/var/data` and set `DATA_DIR=/var/data`. Free instances without persistent storage should use disposable data only.

## Security Considerations

CollabSpace verifies file integrity during protected operations and explicit scans. HMAC-based verification depends on the confidentiality of the server's integrity key.

The application does not provide continuous intrusion monitoring, file encryption at rest, malware scanning, or independent disaster recovery.

Keep credentials, environment files, account data, uploaded files, and security keys private. Back up the data directory and corresponding keys securely before migrating or redeploying an existing workspace.
