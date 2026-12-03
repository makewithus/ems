# from fastapi import FastAPI
# from fastapi.middleware.cors import CORSMiddleware
# from dotenv import load_dotenv
# from app.api.intent import router as intent_router
# from app.api.voice import router as voice_router
# from app.api.actions import router as actions_router

# load_dotenv()

# app = FastAPI(title="Google docs automation")
# app.add_middleware(
#     CORSMiddleware,
#     allow_origins=[
#         "http://localhost:3000",
#         "http://localhost:5173",
#         "https://ems-ashen-eight.vercel.app",
#     ],
#     allow_credentials=True,
#     allow_methods=["*"],
#     allow_headers=["*"],
# )


# # app.add_middleware(
# #     CORSMiddleware,
# #     allow_origins=["*"],  # ← sabse simple fix — sab allow karo
# #     allow_credentials=True,
# #     allow_methods=["*"],
# #     allow_headers=["*"],
# #     # allow_credentials=True,
# #     # allow_methods=["*"],
# #     # allow_headers=["*"],
# # )

# app.include_router(intent_router, prefix="/api")
# app.include_router(voice_router, prefix="/api")
# app.include_router(actions_router, prefix="/api/actions")
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from app.api.intent import router as intent_router
from app.api.voice import router as voice_router
from app.api.actions import router as actions_router
from app.auth import require_admin

load_dotenv()

app = FastAPI(title="Google docs automation")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://localhost:3001",
        "http://localhost:5173",
        "https://ems-ashen-eight.vercel.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# SECURITY: every API route requires a verified Firebase ID token of an admin user.
_auth = [Depends(require_admin)]
app.include_router(intent_router, prefix="/api", dependencies=_auth)
app.include_router(voice_router, prefix="/api", dependencies=_auth)
app.include_router(actions_router, prefix="/api/actions", dependencies=_auth)