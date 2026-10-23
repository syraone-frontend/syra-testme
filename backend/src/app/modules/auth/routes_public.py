import asyncio

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status

from ...api.deps import get_current_user, get_db_dep
from ...core.config import get_settings
from ...core.limiter import limiter
from ...models import User
from ...utils.request_ip import get_request_ip
from ...services.email import (
    get_email_delivery_status,
    send_password_changed_email,
    send_password_reset_email,
    send_welcome_email,
)
from .repository import AuthRepository
from .schemas import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    Message,
    RefreshRequest,
    ResetPasswordRequest,
    SignupRequest,
    Token,
    TokenRefresh,
    UserRead,
)
from .service import AuthService
from ...core.i18n import translate as _t


router = APIRouter()


# NOTE: no `from __future__ import annotations` in this module. slowapi's wrapper carries its own
# __globals__, so FastAPI could not resolve string annotations through it (request bodies would
# turn into query params and /openapi.json would fail). Keep @router.* OUTERMOST, @limiter.limit
# inside it, otherwise FastAPI registers the undecorated function and the limit never runs.
# The limits are callables so each request reads the current settings value.
def _login_rate_limit() -> str:
    return get_settings().RATE_LIMIT_LOGIN


def _refresh_rate_limit() -> str:
    return get_settings().RATE_LIMIT_REFRESH


def _forgot_rate_limit() -> str:
    return get_settings().RATE_LIMIT_FORGOT


def _service_from_db(db=Depends(get_db_dep)) -> AuthService:
    return AuthService(AuthRepository(db))


def _request_ip(request: Request | None) -> str | None:
    return get_request_ip(request)


async def _bg_send_welcome_email(user: User):
    await send_welcome_email(user)


async def _bg_send_password_changed_email(user: User):
    await send_password_changed_email(user)


async def _bg_send_password_reset_email(user: User, token: str):
    await send_password_reset_email(user, token)


@router.get("/signup-status")
def signup_status(service: AuthService = Depends(_service_from_db)):
    return service.signup_status()


@router.post("/signup", response_model=Message)
@limiter.limit(_login_rate_limit)
def signup(
    request: Request,
    body: SignupRequest,
    background: BackgroundTasks,
    service: AuthService = Depends(_service_from_db),
):
    user = service.signup(body)
    background.add_task(_bg_send_welcome_email, user)
    return Message(detail=_t("signup_successful", request))


@router.post("/login", response_model=Token)
@limiter.limit(_login_rate_limit)
def login(
    request: Request,
    body: LoginRequest,
    service: AuthService = Depends(_service_from_db),
):
    return service.login(body, request_ip=_request_ip(request))


@router.post("/refresh", response_model=TokenRefresh)
@limiter.limit(_refresh_rate_limit)
def refresh(
    request: Request,
    body: RefreshRequest,
    service: AuthService = Depends(_service_from_db),
):
    del request
    return service.refresh_access_token(body)


@router.get("/me", response_model=UserRead)
def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post("/logout", response_model=Message)
def logout(
    request: Request,
    current_user: User = Depends(get_current_user),
    service: AuthService = Depends(_service_from_db),
):
    return service.logout(current_user=current_user, request_ip=_request_ip(request))


@router.post("/change-password", response_model=Message)
def change_password(
    body: ChangePasswordRequest,
    background: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    service: AuthService = Depends(_service_from_db),
):
    response = service.change_password(current_user=current_user, body=body)
    background.add_task(_bg_send_password_changed_email, current_user)
    return response


@router.post("/forgot-password", status_code=202, response_model=Message)
@limiter.limit(_forgot_rate_limit)
def forgot_password(
    request: Request,
    body: ForgotPasswordRequest,
    background: BackgroundTasks,
    service: AuthService = Depends(_service_from_db),
):
    email_ready, email_error = get_email_delivery_status()
    if not email_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=email_error or _t("password_reset", request),
        )
    user, token = service.prepare_password_reset(body)
    if user and token:
        background.add_task(_bg_send_password_reset_email, user, token)
    return Message(detail=_t("reset_link_sent", request))


@router.post("/reset-password", response_model=Message)
@limiter.limit(_login_rate_limit)
def reset_password(
    request: Request,
    body: ResetPasswordRequest,
    service: AuthService = Depends(_service_from_db),
):
    del request
    return service.reset_password(body)


__all__ = ["router"]
