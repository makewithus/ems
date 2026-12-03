"""
Request authentication for the EMS backend.

Every API route requires a valid Firebase ID token (sent by the EMS frontend as
`Authorization: Bearer <token>`) belonging to an HR / super admin user.

- The token signature, expiry and audience (FIREBASE_PROJECT_ID) are verified
  against Google's public keys.
- The caller's role is read from Firestore `users/{uid}.role` using the same
  service-account credentials the rest of the backend already uses.

Fails closed: if the token is missing/invalid, the role cannot be confirmed, or
FIREBASE_PROJECT_ID is not configured, the request is rejected.
"""

import json
import os
from functools import lru_cache

from fastapi import Header, HTTPException, status
from google.auth.transport import requests as google_requests
from google.cloud import firestore
from google.oauth2 import id_token, service_account

ADMIN_ROLES = {"super_admin", "hr_admin", "admin"}

_google_request = google_requests.Request()


@lru_cache(maxsize=1)
def _firestore_client() -> firestore.Client:
    scopes = ["https://www.googleapis.com/auth/datastore"]
    creds_json = os.getenv("GOOGLE_SERVICE_ACCOUNT_JSON")
    if creds_json:
        creds = service_account.Credentials.from_service_account_info(json.loads(creds_json), scopes=scopes)
    else:
        creds_path = os.getenv("GOOGLE_CREDENTIALS_PATH", "credentials/google_service_account.json")
        creds = service_account.Credentials.from_service_account_file(creds_path, scopes=scopes)
    return firestore.Client(project=os.getenv("FIREBASE_PROJECT_ID"), credentials=creds)


def _normalize_role(role) -> str:
    return str(role or "").strip().lower().replace("-", "_").replace(" ", "_")


def require_admin(authorization: str | None = Header(default=None)) -> dict:
    """FastAPI dependency: returns the verified token claims for an admin caller."""
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if not authorization or not authorization.lower().startswith("bearer "):
        raise unauthorized
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise unauthorized

    project_id = os.getenv("FIREBASE_PROJECT_ID")
    if not project_id:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Server auth is not configured (FIREBASE_PROJECT_ID missing).",
        )

    try:
        claims = id_token.verify_firebase_token(token, _google_request, audience=project_id)
    except Exception:
        raise unauthorized

    uid = (claims or {}).get("user_id") or (claims or {}).get("sub")
    if not uid:
        raise unauthorized

    try:
        snap = _firestore_client().collection("users").document(uid).get()
        role = _normalize_role(snap.to_dict().get("role")) if snap.exists else ""
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not verify user role.",
        )

    if role not in ADMIN_ROLES:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required.")

    return claims
