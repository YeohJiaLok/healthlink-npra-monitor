# HealthLink: how it works

Installation is in the [README](../README.md).

## API

`GET /doctors`, `POST /consultations` and `GET /consultations` are the main routes. The rest:

| Route | Access |
| --- | --- |
| `POST /auth/login`, `/auth/register`, `/auth/logout`, `GET /auth/me` | Public / signed in |
| `POST /auth/password` | Signed in, with the current password |
| `GET /doctors/:id/slots` | Signed in |
| `POST /doctors`, `PUT` and `DELETE /doctors/:id` | Admin |
| `GET`, `PATCH`, `DELETE /consultations/:id` | Owner, the doctor, or admin, as above |
| `GET` and `PUT /profile` | Patient, own profile |
| `GET /consultations/:id/patient` | The doctor of that consultation; each view is logged |
| `GET /certificates`, `/certificates/:id` | The patient or the issuing doctor |
| `POST /consultations/:id/certificate`, `/certificates/:id/revoke` | The doctor of that consultation |
| `GET /certificates/verify/:code` | Public; name masked, no medical detail |
| `GET` and `POST /users`, `PUT` and `DELETE /users/:id`, `GET /audit` | Admin |

The web app calls the same routes under `/api`. Deletes are soft: bookings become Cancelled, doctors and users become inactive.

## Booking

The home page follows the mockup: Available Doctors, My Consultations beside it, and the booking panel sliding in. One deliberate difference: My Consultations is hidden while the booking panel is open, to keep the focus on the form, and returns when it closes. Added on top: each doctor's exact location, filters for state, area and specialty (with the next closest doctors listed below), and a full history page (upcoming and past visits) behind "View all consultations".

## Medical certificates

Issued only for a completed visit, by its doctor, for 1 to 14 days from the visit day or the day after. They are never edited, only revoked, and do not show a diagnosis. Anyone holding one can check its code at `/verify`. Demo certificates are marked as samples.

## Security

- scrypt password hashes; the session is an httpOnly, SameSite=Strict cookie, and only its hash is stored. 30 minutes idle, 8 hours maximum.
- A password chosen by an admin is temporary. Nothing else works until the person replaces it, so an admin never knows a doctor's password. Changing a password signs out every other device.
- A patient can hold 5 upcoming consultations at most, so one account cannot block every doctor.
- State changes need an allowed origin and a per-session CSRF token.
- Roles and row ownership are enforced in the API. Someone else's record returns 404. Angular guards are only for convenience.
- A unique database index prevents double booking, even for simultaneous requests.
- Rate limits on sign-in, password changes and the API (page files are not counted, because a clinic shares one address), strict input validation, Content Security Policy, and an audit log without medical details.

## Not included

Real chat or video, email verification, password reset by email (an admin can set a temporary one), MFA, backups, and encryption at rest. SQLite and the in-memory rate limiter suit one server; use PostgreSQL and a shared store for more. For production, set `NODE_ENV=production` (this turns demo accounts off and secure cookies on), use HTTPS, and see `healthlink/api/.env.example`.
