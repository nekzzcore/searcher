#!/bin/sh
# Works from a desktop launcher without relying on the terminal's current directory.
set -u
PROJECT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"
cd "$PROJECT_DIR" || exit 1
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/searcher"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/launcher.log"
if [ -x "$PROJECT_DIR/.venv/bin/python" ]; then
  export PATH="$PROJECT_DIR/.venv/bin:$PATH"
fi
if ! command -v npm >/dev/null 2>&1 || [ ! -x "$PROJECT_DIR/node_modules/electron/dist/electron" ]; then
  printf '%s\n' 'Searcher: Node/npm или Electron не установлен. Выполните npm install в папке проекта.' >> "$LOG_FILE"
  command -v notify-send >/dev/null 2>&1 && notify-send Searcher 'Нужна установка зависимостей. См. README.md.'
  exit 1
fi
npm start -- --replace >> "$LOG_FILE" 2>&1
RESULT=$?
if [ "$RESULT" -ne 0 ] && command -v notify-send >/dev/null 2>&1; then
  notify-send Searcher "Не удалось запустить приложение. Лог: $LOG_FILE"
fi
exit "$RESULT"
