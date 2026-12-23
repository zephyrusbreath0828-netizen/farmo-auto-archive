# pytest 用: scripts/ を import パスに追加（テストは from split import ... 形式）
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"))
