from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from api.dependencies import get_current_user
from core.rate_limit import limiter
from core.security import create_access_token, get_password_hash, verify_password
from db.database import get_db
from models.user import User
from schemas.token import Token
from schemas.user import UserCreate, UserResponse

router = APIRouter()

# Pre-computed hash so failed logins for unknown users take as long as wrong passwords.
_DUMMY_HASH = get_password_hash("timing-equalizer-password")


def _token_for(user: User) -> Token:
    return Token(access_token=create_access_token(user.id), user=UserResponse.model_validate(user))


@router.post("/register", response_model=Token, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
def register(request: Request, user_in: UserCreate, db: Session = Depends(get_db)):
    exists = db.scalar(
        select(User.id).where(
            or_(func.lower(User.email) == user_in.email, func.lower(User.username) == user_in.username.lower())
        )
    )
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="That username or email is already registered")
    user = User(username=user_in.username, email=user_in.email, hashed_password=get_password_hash(user_in.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return _token_for(user)


@router.post("/login", response_model=Token)
@limiter.limit("10/minute")
def login(request: Request, form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    ident = form_data.username.strip()
    user = db.scalar(
        select(User).where(or_(func.lower(User.email) == ident.lower(), func.lower(User.username) == ident.lower()))
    )
    valid = verify_password(form_data.password, user.hashed_password if user else _DUMMY_HASH)
    if not user or not valid:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _token_for(user)


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)):
    return current_user
