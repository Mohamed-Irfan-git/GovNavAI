"""Gemini-friendly copies of our output schemas.

Our models forbid unknown fields (``extra="forbid"``), which puts ``additionalProperties: false``
into their JSON Schema. Gemini's structured-output ``response_schema`` does not accept that
keyword and rejects the request with 400 INVALID_ARGUMENT. :func:`for_gemini` builds a copy of a
model, and of every model nested in it, with the same fields and aliases but without the
``forbid``. It is only the schema we send to the model: callers still validate the reply with the
strict model.
"""

from __future__ import annotations

import functools
import operator
import types
from typing import Any, TypeVar, Union, cast, get_args, get_origin

from pydantic import BaseModel, ConfigDict

M = TypeVar("M", bound=BaseModel)


@functools.cache
def for_gemini(model: type[M]) -> type[M]:
    """A lenient copy of ``model`` (cached), safe to pass as a Gemini response schema."""
    fields = model.model_fields
    namespace: dict[str, Any] = {
        "__module__": model.__module__,
        "__doc__": model.__doc__,
        "model_config": ConfigDict(**{**model.model_config, "extra": "ignore"}),
        "__annotations__": {name: _relax(f.annotation) for name, f in fields.items()},
    }
    namespace.update({name: f for name, f in fields.items()})
    return cast(type[M], type(model.__name__, (model,), namespace))


def _relax(tp: Any) -> Any:
    if isinstance(tp, type) and issubclass(tp, BaseModel):
        return for_gemini(tp)
    origin, args = get_origin(tp), get_args(tp)
    if not args:
        return tp
    relaxed = tuple(_relax(a) for a in args)
    if origin in (Union, types.UnionType):
        return functools.reduce(operator.or_, relaxed)
    return origin[relaxed] if origin is not None else tp
