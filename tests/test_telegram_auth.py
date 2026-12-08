import asyncio
import importlib.util
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('telegram_engine', Path(__file__).resolve().parents[1] / 'python/telegram_engine.py')
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)
errors = ModuleType('telethon.errors')
for name in ['SessionPasswordNeededError', 'PhoneCodeInvalidError', 'PhoneCodeExpiredError', 'PasswordHashInvalidError', 'RPCError']:
    setattr(errors, name, type(name, (Exception,), {}))
class FloodWaitError(Exception):
    seconds = 60
errors.FloodWaitError = FloodWaitError

class AuthTests(unittest.IsolatedAsyncioTestCase):
    async def test_code_retry_and_2fa_retry(self):
        events = []
        responses = iter(['00000', '12345', 'wrong-password', 'correct-password'])
        class Client:
            async def is_user_authorized(self): return False
            async def send_code_request(self, phone): return SimpleNamespace(phone_code_hash='test-hash')
            async def sign_in(self, **kwargs):
                if 'code' in kwargs:
                    if kwargs['code'] == '00000': raise errors.PhoneCodeInvalidError()
                    assert kwargs['phone_code_hash'] == 'test-hash'
                    raise errors.SessionPasswordNeededError()
                if kwargs['password'] == 'wrong-password': raise errors.PasswordHashInvalidError()
            async def get_me(self): return SimpleNamespace(bot=False, phone='15555550123')
        async def input_value(): return {'value': next(responses)}
        with patch.dict(sys.modules, {'telethon.errors': errors}), patch.object(engine, 'json_input', input_value), patch.object(engine, 'emit', lambda **data: events.append(data)):
            self.assertEqual(await engine.authenticate(Client(), '+15555550123'), 0)
        self.assertEqual([e['state'] for e in events], ['code', 'code', 'password', 'password', 'authorized'])
        self.assertFalse(any('correct-password' in str(e) for e in events))

    async def test_flood_wait_is_reported_without_retry_loop(self):
        events = []
        class Client:
            async def is_user_authorized(self): return False
            async def send_code_request(self, phone): raise FloodWaitError()
        with patch.dict(sys.modules, {'telethon.errors': errors}), patch.object(engine, 'emit', lambda **data: events.append(data)):
            self.assertEqual(await engine.authenticate(Client(), '+15555550123'), 2)
        self.assertEqual(events[-1]['state'], 'error')
        self.assertIn('60', events[-1]['message'])

    async def test_existing_other_account_is_not_logged_out(self):
        events = []
        class Client:
            async def is_user_authorized(self): return True
            async def get_me(self): return SimpleNamespace(phone='15555550999')
        with patch.dict(sys.modules, {'telethon.errors': errors}), patch.object(engine, 'emit', lambda **data: events.append(data)):
            self.assertEqual(await engine.authenticate(Client(), '+15555550123'), 2)
        self.assertEqual(events[-1]['state'], 'error')

    async def test_expected_username_is_verified_case_insensitively(self):
        events = []
        class Client:
            async def is_user_authorized(self): return True
            async def get_me(self): return SimpleNamespace(phone='15555550123', bot=False, username='Sayonaraa76')
        with patch.dict(sys.modules, {'telethon.errors': errors}), patch.object(engine, 'emit', lambda **data: events.append(data)):
            self.assertEqual(await engine.authenticate(Client(), '+15555550123', 'sayonaraa76'), 0)
        self.assertEqual(events[-1]['state'], 'authorized')

    async def test_another_username_is_not_accepted_as_requested_account(self):
        events = []
        class Client:
            async def is_user_authorized(self): return True
            async def get_me(self): return SimpleNamespace(phone='15555550123', bot=False, username='another_account')
        with patch.dict(sys.modules, {'telethon.errors': errors}), patch.object(engine, 'emit', lambda **data: events.append(data)):
            self.assertEqual(await engine.authenticate(Client(), '+15555550123', 'sayonaraa76'), 2)
        self.assertEqual(events[-1]['state'], 'error')
        self.assertIn('@sayonaraa76', events[-1]['message'])

    async def test_publication_window_rejects_old_unknown_future_and_naive_dates(self):
        from datetime import datetime, timedelta, timezone
        now = datetime(2026, 11, 11, 12, tzinfo=timezone.utc)
        self.assertTrue(engine.is_recent(now-timedelta(hours=48), now))
        for value in [None, now.replace(tzinfo=None), now+timedelta(seconds=1), now-timedelta(hours=48, seconds=1), now-timedelta(days=600)]:
            self.assertFalse(engine.is_recent(value, now))

    async def test_history_pass_stops_at_cutoff_and_keeps_only_recent_messages(self):
        from datetime import datetime, timedelta, timezone
        now = datetime(2026, 11, 11, 12, tzinfo=timezone.utc)
        messages = [SimpleNamespace(id=1, date=now+timedelta(minutes=1)), SimpleNamespace(id=2, date=now-timedelta(minutes=1)), SimpleNamespace(id=3, date=now-timedelta(days=600))]
        delivered=[]
        class Client:
            async def iter_messages(self, entity, limit):
                for item in messages:
                    yield item
        async def publish(message): delivered.append(message.id)
        await engine.recent_history(Client(), 'channel', publish, now)
        self.assertEqual(delivered, [2])

    async def test_incremental_history_uses_watermark_without_startup_limit(self):
        from datetime import datetime, timezone
        now = datetime.now(timezone.utc)
        calls = []
        class Client:
            async def iter_messages(self, entity, **options):
                calls.append(options)
                yield SimpleNamespace(id=202, date=now)
        delivered = []
        async def publish(message): delivered.append(message.id)
        await engine.recent_history(Client(), 'channel', publish, now, min_id=200)
        self.assertEqual(calls, [{'limit': None, 'min_id': 200}])
        self.assertEqual(delivered, [202])

    async def test_whole_telegram_message_and_hidden_links_survive(self):
        original = 'Нужен Python бот\n' + '  Строка требований\n' * 10000
        formatted = original + '[Документация](https://example.test/hidden)'
        message = SimpleNamespace(raw_text=original, text=formatted, entities=[SimpleNamespace(url='https://example.test/hidden')])
        content, raw, links = engine.message_content(message)
        self.assertEqual(content, formatted)
        self.assertEqual(raw, original)
        self.assertEqual(links, ['https://example.test/hidden'])
        message.text = original
        content, _, _ = engine.message_content(message)
        self.assertTrue(content.startswith(original))
        self.assertTrue(content.endswith('https://example.test/hidden'))

if __name__ == '__main__': unittest.main()
