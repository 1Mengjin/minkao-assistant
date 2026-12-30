#!/usr/bin/env python3
"""一键执行数据构建与全量校验流水线。"""

from __future__ import annotations

import build_kaoqing
import build_pack_manifests
import build_papers
import validate_data


def main() -> None:
    build_papers.main()
    build_kaoqing.main(["--province", "all"])
    build_pack_manifests.main()
    validate_data.main()


if __name__ == "__main__":
    main()
