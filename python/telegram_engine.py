"""JSON-lines IPC: stdout is protocol, diagnostics go to stderr. No joining channels."""
import argparse
import asyncio
import json
import os
from pathlib import Path
import sys
from datetime import datetime, timedelta, timezone
from contextlib import suppress


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def message_content(message):
    """Telethon .text retains formatting and hidden TextUrl targets; no length limit."""
    original = getattr(message, 'raw_text', None) or ''
    formatted = getattr(message, 'text', None)
    text = formatted if isinstance(formatted, str) and formatted else original
    urls = list(dict.fromkeys(entity.url for entity in (getattr(message, 'entities', None) or [])
                             if isinstance(getattr(entity, 'url', None), str) and entity.url))
    # Some custom Telethon parse modes omit targets from .text; keep those as well.
    missing = [url for url in urls if url not in text]
    if missing:
        text += '\n\nСкрытые ссылки из сообщения:\n' + '\n'.join(missing)
    return text, original, urls


async def json_input():
    line = await asyncio.to_thread(sys.stdin.readline)
    if not line:
        raise EOFError('Ввод закрыт')
    return json.loads(line)


async def authenticate(client, phone, expected_username=None):
    from telethon.errors import (SessionPasswordNeededError, PhoneCodeInvalidError,
                                 PhoneCodeExpiredError, PasswordHashInvalidError,
                                 FloodWaitError, RPCError)
    try:
        if await client.is_user_authorized():
            me = await client.get_me()
            if (me.phone or '').lstrip('+') != phone.lstrip('+'):
                emit(type='auth', state='error', message='В этой сессии уже сохранён другой номер. Используйте отдельный SEARCHER_DATA_DIR.')
                return 2
        else:
            sent = await client.send_code_request(phone)
            emit(type='auth', state='code', message='Код отправлен Telegram. Введите его ниже (он может прийти в приложение, а не SMS).')
            while True:
                command = await json_input()
                try:
                    await client.sign_in(phone=phone, code=str(command.get('value', '')).replace(' ', ''), phone_code_hash=sent.phone_code_hash)
                    break
                except PhoneCodeInvalidError:
                    emit(type='auth', state='code', message='Неверный код. Проверьте и введите повторно.')
                except PhoneCodeExpiredError:
                    emit(type='auth', state='error', message='Срок действия кода истёк. Подключитесь заново.')
                    return 2
                except SessionPasswordNeededError:
                    emit(type='auth', state='password', message='Включена двухэтапная проверка. Введите облачный пароль Telegram.')
                    while True:
                        password = (await json_input()).get('value', '')
                        try:
                            await client.sign_in(password=password)
                            password = None
                            break
                        except PasswordHashInvalidError:
                            password = None
                            emit(type='auth', state='password', message='Неверный облачный пароль. Попробуйте ещё раз.')
                    break
        me = await client.get_me()
        if me.bot:
            emit(type='auth', state='error', message='Нужен пользовательский аккаунт, не бот.')
            return 2
        if expected_username and (getattr(me,'username',None) or '').casefold() != expected_username.lstrip('@').casefold():
            emit(type='auth', state='error', message=f'Эта сессия не принадлежит @{expected_username}. Автоматический выход из аккаунта не выполняется.')
            return 2
        emit(type='auth', state='authorized', message='Telegram подключён. Код и пароль не сохраняются.')
        return 0
    except FloodWaitError as exc:
        emit(type='auth', state='error', message=f'Telegram ограничил вход: повторите через {exc.seconds} сек.')
        return 2
    except RPCError as exc:
        emit(type='auth', state='error', message=f'Не удалось войти: {type(exc).__name__}. Проверьте API_ID, API_HASH и телефон.')
        return 2


def is_recent(date, now=None):
    if not isinstance(date, datetime) or date.tzinfo is None:
        return False
    now = now or datetime.now(timezone.utc)
    return now - timedelta(hours=48) <= date <= now


async def recent_history(client, entity, publish, now=None, min_id=0):
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(hours=48)
    options = {'limit': None if min_id else 200}
    if min_id:
        options['min_id'] = min_id
    async for message in client.iter_messages(entity, **options):
        if isinstance(message.date, datetime) and message.date.tzinfo and message.date < cutoff:
            break
        if is_recent(message.date, now):
            await publish(message)


async def main(args):
    from dotenv import load_dotenv
    from telethon import TelegramClient, events
    from telethon.errors import RPCError
    from telethon.tl.functions.channels import GetParticipantRequest
    from telethon.tl.types import User
    load_dotenv(Path(__file__).resolve().parents[1] / '.env')
    root = Path(args.data_dir) if args.data_dir else Path(os.environ.get('SEARCHER_DATA_DIR', Path.home() / '.searcher'))
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    config_file = root / 'telegram-credentials.json'
    credentials = json.loads(config_file.read_text()) if config_file.exists() else {
        'apiId': os.getenv('TG_API_ID'), 'apiHash': os.getenv('TG_API_HASH'), 'phone': os.getenv('TG_PHONE', '')}
    if args.auth_json:
        credentials = await json_input()
    if not credentials.get('apiId') or not credentials.get('apiHash'):
        print('Заполните API_ID и API_HASH в настройках Telegram', file=sys.stderr)
        return 2
    client = TelegramClient(str(root / 'telegram'), int(credentials['apiId']), credentials['apiHash'], flood_sleep_threshold=0 if args.auth_json else 60)
    heartbeat_task = None
    history_task = None
    try:
        await asyncio.wait_for(client.connect(), timeout=30)
        if args.auth_json:
            return await authenticate(client, credentials['phone'], args.expected_username)
        if args.login:
            await client.start()
            print('Авторизация выполнена. Теперь запустите Searcher.', file=sys.stderr)
            return 0
        if not await client.is_user_authorized():
            return 2
        me = await client.get_me()
        if me.bot:
            print('Требуется пользовательский аккаунт.', file=sys.stderr)
            return 2
        if args.expected_username and (getattr(me,'username',None) or '').casefold() != args.expected_username.lstrip('@').casefold():
            print('ACCOUNT_MISMATCH', file=sys.stderr)
            return 2
        sources = json.loads(args.channels)
        watched = {}
        entities = {}
        latest = {}
        for source in sources:
            try:
                entity = await client.get_entity(source['channel'])
                if not getattr(entity, 'username', None):
                    raise ValueError('Только публичные каналы и группы')
                await client(GetParticipantRequest(entity, 'me'))
                from telethon.utils import get_peer_id
                watched[get_peer_id(entity)] = source
                entities[get_peer_id(entity)] = entity
                emit(type='status', id=source['id'], state='idle', connected=True, lastPublicationAt=None, message='Telegram подключён. Загружаю публикации за 48 часов…')
            except (RPCError, ValueError) as exc:
                emit(type='status', id=source['id'], state='error', message=f'Проверьте канал и подписку: {type(exc).__name__}')
        if not watched:
            return 3

        def connection_status(source, confirmed=None):
            connected = client.is_connected() if confirmed is None else confirmed
            date = latest.get(source['id'])
            fresh = is_recent(date)
            emit(type='status', id=source['id'], connected=connected,
                 state='online' if connected and fresh else 'idle' if connected else 'error',
                 lastPublicationAt=date.isoformat() if date else None,
                 message='Telegram: живое соединение, свежие публикации' if connected and fresh else
                         'Telegram подключён; свежих публикаций за 48 часов пока нет' if connected else
                         'Telegram переподключается; живое соединение не подтверждено')

        async def publish(message, source, chat):
            if not is_recent(message.date):
                return
            content, original, hidden_links = message_content(message)
            if not content:
                return
            if source['id'] not in latest or message.date > latest[source['id']]:
                latest[source['id']] = message.date
            profile = {}
            try:
                sender = await message.get_sender()
                if isinstance(sender, User) and not sender.bot:
                    profile = {'username': sender.username or '', 'name': ' '.join(x for x in [sender.first_name, sender.last_name] if x)}
            except RPCError:
                pass
            profile['links'] = [url for url in hidden_links if url.startswith('https://')]
            emit(type='order', order={'description': content, 'text': content, 'originalText': original,
                 'contentSource': 'telegram-native', 'url': f'https://t.me/{chat.username}/{message.id}',
                 'sourceId': source['id'], 'source': source['name'], 'createdAt': message.date.isoformat(), 'client': profile})
            connection_status(source)

        @client.on(events.NewMessage(chats=list(watched)))
        async def on_message(event):
            try:
                source = watched.get(event.chat_id)
                if source:
                    await publish(event.message, source, entities[event.chat_id])
            except Exception as exc:
                print(f'Ошибка события: {type(exc).__name__}', file=sys.stderr)

        async def heartbeat():
            while True:
                connected = client.is_connected()
                if connected:
                    try:
                        account = await asyncio.wait_for(client.get_me(), timeout=10)
                        connected = bool(account) and (not args.expected_username or (getattr(account, 'username', None) or '').casefold() == args.expected_username.lstrip('@').casefold())
                    except (asyncio.TimeoutError, RPCError, OSError):
                        connected = False
                for source in watched.values():
                    connection_status(source, connected)
                await asyncio.sleep(20)
        heartbeat_task = asyncio.create_task(heartbeat())
        # Live events stay subscribed; periodic catch-up also recovers missed updates.
        async def refresh_history():
            watermarks = {}
            while True:
                started = asyncio.get_running_loop().time()
                for peer, source in watched.items():
                    try:
                        newest = watermarks.get(peer, 0)
                        async def deliver(message, source=source, chat=entities[peer]):
                            nonlocal newest
                            await publish(message, source, chat)
                            newest = max(newest, message.id)
                        await recent_history(client, entities[peer], deliver, min_id=watermarks.get(peer, 0))
                        watermarks[peer] = newest
                        connection_status(source)
                    except (RPCError, OSError, asyncio.TimeoutError) as exc:
                        print(f'История недоступна: {type(exc).__name__}', file=sys.stderr)
                    await asyncio.sleep(2.5)
                elapsed = asyncio.get_running_loop().time() - started
                await asyncio.sleep(max(1, 60 - elapsed))
        history_task = asyncio.create_task(refresh_history())

        await client.run_until_disconnected()
        return 0
    finally:
        for task in (heartbeat_task, history_task):
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        await client.disconnect()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--login', action='store_true')
    parser.add_argument('--auth-json', action='store_true')
    parser.add_argument('--data-dir')
    parser.add_argument('--channels', default='[]')
    parser.add_argument('--expected-username')
    args = parser.parse_args()
    try:
        sys.exit(asyncio.run(main(args)))
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        if args.auth_json:
            emit(type='auth', state='error', message=('Установите Python-зависимости: .venv/bin/pip install -r python/requirements.txt' if isinstance(exc, ModuleNotFoundError) else f'Не удалось подключиться: {type(exc).__name__}. Проверьте сеть и Python-зависимости.'))
        else:
            print(f'Telegram error: {type(exc).__name__}', file=sys.stderr)
        sys.exit(1)
