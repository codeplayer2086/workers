# Receives a temporary signed test session over stdin; never writes credentials to disk.
import json, sys, re
from playwright.sync_api import sync_playwright, expect
config=json.load(sys.stdin)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/google-chrome',headless=True,args=['--no-sandbox'])
 context=browser.new_context(viewport={'width':1440,'height':1000})
 context.add_cookies([{'name':'maktab_session','value':config['token'],'url':config['base'],'httpOnly':True,'sameSite':'Lax'}])
 page=context.new_page()
 def section(status):
  page.goto(config['base']+'/employee/contracts?status='+status)
  page.get_by_label('Search lifecycle workers').fill(config['reference'])
  expect(page.get_by_role('link',name='LIFECYCLE TEST WORKER',exact=True)).to_be_visible(timeout=20000)
 page.goto(config['base']+'/employee')
 summary=page.get_by_role('region',name='Contract lifecycle summary')
 expect(summary).to_be_visible(timeout=20000)
 expect(summary.get_by_role('link',name=re.compile('Problematic Contract'))).to_be_visible()
 section('contacted')
 page.get_by_role('button',name='Report Problem',exact=True).click()
 page.get_by_label('Problem description *').fill('Browser test problem')
 page.get_by_role('button',name='Review and confirm',exact=True).click()
 with page.expect_response(lambda r:'/lifecycle' in r.url and r.request.method=='POST') as r:
  page.get_by_role('button',name='Confirm decision',exact=True).click()
 assert r.value.status==200
 section('problematic_contract')
 expect(page.get_by_text('Browser test problem',exact=True)).to_be_visible()
 page.get_by_role('button',name='Mark as Solved',exact=True).click()
 page.get_by_label('Resolution notes *').fill('Resolved through browser test')
 page.get_by_role('button',name='Review and confirm',exact=True).click()
 expect(page.get_by_role('alertdialog')).to_contain_text('original contact date and deadline')
 with page.expect_response(lambda r:'/lifecycle' in r.url and r.request.method=='POST') as r:
  page.get_by_role('button',name='Confirm decision',exact=True).click()
 assert r.value.status==200
 section('contacted')
 data=context.request.get(config['base']+'/api/workers/'+config['workerId']+'/lifecycle').json()
 assert data['lifecycle']['countdownDeadline']==config['deadline']
 assert data['problems'][-1]['decision']=='solved'
 page.reload()
 expect(page.get_by_label('Search lifecycle workers')).to_be_visible()
 for width in [1440,375]:
  page.set_viewport_size({'width':width,'height':900})
  page.get_by_label('Search lifecycle workers').fill(config['reference'])
  expect(page.get_by_role('link',name='LIFECYCLE TEST WORKER',exact=True)).to_be_visible(timeout=20000)
  assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'Horizontal overflow at '+str(width)
  page.screenshot(path='/tmp/contract-lifecycle-'+str(width)+'.png',full_page=True)
 context.close();browser.close()
print('PASS: browser problem reporting, confirmation, resolution, refresh persistence, and desktop/mobile layouts.')
