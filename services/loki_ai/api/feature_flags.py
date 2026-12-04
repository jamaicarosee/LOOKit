"""Fail-closed feature flags shared by command and speech endpoints."""
import os

def enabled(name):
    return os.getenv(name, "false").strip().lower() == "true"

def voice_enabled():
    return enabled("LOKI_COMMANDS_ENABLED") and enabled("LOKI_VOICE_ENABLED")
