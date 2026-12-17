"""User-facing errors and logs without credentials or database diagnostics."""
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import sys

import psycopg
from database import InputError

logger = logging.getLogger("bookstore")
logger.addHandler(logging.NullHandler())
logger.propagate = False


def configure_logging():
    logger.setLevel(logging.INFO)
    for handler in list(logger.handlers):
        handler.close()
        logger.removeHandler(handler)
    path = os.environ.get("APP_LOG_FILE", "/logs/bookstore.log")
    if path:
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(target, maxBytes=2_000_000, backupCount=2, encoding="utf-8")
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logger.addHandler(handler)
    else:
        logger.addHandler(logging.NullHandler())


def success(message):
    print(message, flush=True)
    logger.info(message)


def failure(marker):
    # Callers supply fixed event names, never user input or exception messages.
    print(marker, file=sys.stderr, flush=True)
    logger.warning(marker)


def friendly_error(error):
    if isinstance(error, InputError):
        return str(error)
    if isinstance(error, psycopg.errors.UniqueViolation):
        return "Запись с таким уникальным значением уже существует."
    if isinstance(error, psycopg.errors.ForeignKeyViolation):
        return "Связанная запись не найдена. Проверьте идентификаторы."
    if isinstance(error, psycopg.errors.NotNullViolation):
        return "Заполните все обязательные поля."
    if isinstance(error, psycopg.errors.CheckViolation):
        return "Проверьте цену, количество и статус записи."
    if isinstance(error, psycopg.errors.InsufficientPrivilege):
        return "У пользователя нет прав для этой операции."
    if isinstance(error, psycopg.errors.QueryCanceled):
        return "Превышено время выполнения запроса. Уточните условия и повторите."
    if isinstance(error, psycopg.DataError):
        return "Неверный тип или формат значения. Проверьте числа и даты."
    if isinstance(error, (psycopg.OperationalError, psycopg.InterfaceError)):
        return "Соединение с базой недоступно. Войдите снова или проверьте запуск сервера."
    return "Не удалось выполнить операцию. Проверьте введённые данные."
