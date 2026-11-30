#!/usr/bin/env python3
"""Shows the shape (keys/types, never values) of the lark-cli app record."""
import json

path = "/home/yaolong/.lark-cli-dsh-superagent/config.json.bak"
data = json.load(open(path, encoding="utf-8"))


def shape(value, depth=0):
    pad = "  " * depth
    if isinstance(value, dict):
        for key, item in value.items():
            if isinstance(item, (dict, list)):
                print(f"{pad}{key}:")
                shape(item, depth + 1)
            else:
                kind = type(item).__name__
                size = len(item) if isinstance(item, str) else ""
                print(f"{pad}{key}: {kind}{'(' + str(size) + ' chars)' if size != '' else ''}")
    elif isinstance(value, list):
        print(f"{pad}[{len(value)} items]")
        if value:
            shape(value[0], depth + 1)
    else:
        print(f"{pad}{type(value).__name__}")


print("top-level keys:", list(data))
shape(data)
