"""Optional local browser smoke. Needs Python Playwright + a local Chromium, no external network."""
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
from urllib.error import HTTPError
import subprocess
import os
ROOT=Path(__file__).resolve().parent
server=subprocess.Popen(['node',str(ROOT/'groups-ui-test-server.mjs')],stdout=subprocess.PIPE,text=True)
try:
 base=server.stdout.readline().strip()
 assert base.startswith('http://127.0.0.1:')
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
  def view(letter):
   context=browser.new_context(viewport={'width':390,'height':844},service_workers='block')
   errors=[]
   context.add_init_script("localStorage.setItem('svyaz-key',location.hostname[0].repeat(32));")
   def route(r):
    u=urlsplit(r.request.url)
    if u.hostname not in ['a.group-test.workers.dev','b.group-test.workers.dev','c.group-test.workers.dev']:
     r.abort();return
    req=Request(base+'/'+u.hostname[0]+u.path+('?' +u.query if u.query else ''),data=r.request.post_data_buffer,method=r.request.method,headers={k:v for k,v in r.request.headers.items() if k in ['authorization','content-type']})
    try: response=urlopen(req,timeout=6)
    except HTTPError as e: response=e
    r.fulfill(status=response.status,headers={k:v for k,v in response.headers.items() if k.lower() not in ['content-length','connection','transfer-encoding']},body=response.read())
   context.route('**/*',route);page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)));page.goto('https://'+letter+'.group-test.workers.dev/')
   expect(page.locator('#app')).to_be_visible(timeout=10000)
   return page,errors
  a,ae=view('a');b,be=view('b');c,ce=view('c')
  expect(a.get_by_role('button',name='Группы',exact=True)).to_be_visible()
  expect(c.get_by_role('button',name='Группы',exact=True)).to_have_count(0)
  a.get_by_role('button',name='Группы',exact=True).click();a.get_by_role('button',name='Создать группу',exact=True).click()
  expect(a.get_by_text('Без сквозного шифрования:',exact=False)).to_be_visible()
  a.get_by_role('textbox',name='Название группы').fill('Семья')
  a.get_by_role('button',name='Создать',exact=True).click()
  expect(a.locator('#toast')).to_contain_text('Подтверди предупреждение')
  a.get_by_role('checkbox').check();a.get_by_role('button',name='Создать',exact=True).click()
  expect(a.locator('#modal-title')).to_have_text('Группы · чат')
  a.get_by_role('button',name='Пригласить участника').click();a.get_by_role('combobox',name='Кого пригласить').select_option(label='B')
  a.get_by_role('button',name='Создать приглашение').click()
  expect(a.locator('#modal-title')).to_have_text('Группы · ссылка')
  link=a.locator('#modal-body input').input_value();assert link.startswith('https://b.group-test.workers.dev/#groupJoin=')
  b.goto(link);expect(b.locator('#modal-title')).to_have_text('Группы · приглашение',timeout=10000)
  assert 'groupJoin' not in b.url
  b.get_by_role('checkbox').first.check();b.get_by_role('button',name='Вступить',exact=True).click()
  expect(b.locator('#modal-title')).to_have_text('Группы · чат')
  a.get_by_role('button',name='Открыть чат').click()
  a.get_by_role('textbox',name='Сообщение в группу').fill('Привет всем')
  a.get_by_role('button',name='Отправить',exact=True).click()
  expect(a.get_by_text('Привет всем',exact=True)).to_be_visible()
  b.get_by_role('button',name='Обновить сообщения').click()
  expect(b.get_by_text('Привет всем',exact=True)).to_be_visible()
  b.get_by_role('textbox',name='Сообщение в группу').fill('Привет от Б')
  b.get_by_role('button',name='Отправить',exact=True).click()
  a.get_by_role('button',name='Обновить сообщения').click()
  expect(a.get_by_text('Привет от Б',exact=True)).to_be_visible()
  assert not ae+be+ce, ae+be+ce
  print('PASS: real production app, synthetic in-memory Worker hosts, disabled gate, consent, group creation, targeted invite, reciprocal text and visible messages')
  browser.close()
finally:
 server.terminate();server.wait(timeout=5)
