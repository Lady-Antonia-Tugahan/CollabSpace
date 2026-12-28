"""Optional real-browser regression test. Use only a disposable local DATA_DIR.
Launch an isolated local test server with NODE_ENV=test EMAIL_PROVIDER=local-test DEMO_MODE=true DATA_DIR=/tmp/collab-browser-test and set TEST_DATA_DIR to the SAME directory. Never use with a real data directory or public deployment. This test uses the test-only outbox and fresh accounts; no demo accounts exist.
"""
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
import os, secrets, json, time, base64, hashlib, hmac, struct

base=os.environ.get('COLLABSPACE_URL','http://localhost:3000')
out=Path(os.environ.get('SCREENSHOT_DIR','browser-test-output'));out.mkdir(exist_ok=True)
data_dir=Path(os.environ['TEST_DATA_DIR'])
recovery={}
def current_totp(key):
    digest=hmac.new(base64.b32decode(key),struct.pack('>Q',int(time.time()//30)),hashlib.sha1).digest()
    offset=digest[-1]&15
    return str((struct.unpack('>I',digest[offset:offset+4])[0]&0x7fffffff)%1000000).zfill(6)
run=secrets.token_hex(4)
password='OnlyForLocalTest123!'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'])
    errors=[]
    contexts=[browser.new_context(viewport={'width':1440,'height':900},permissions=['camera','microphone'],accept_downloads=True) for _ in range(3)]
    a,b,c=[ctx.new_page() for ctx in contexts]
    def register(page,name,tag):
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        page.goto(base)
        expect(page.get_by_role('heading',name='Welcome Back')).to_be_visible()
        assert page.get_by_text('Studio Team',exact=True).count()==0
        expect(page.get_by_text('Enter as Alex',exact=True)).to_have_count(0)
        page.get_by_role('button',name='Create Account',exact=True).click()
        page.get_by_label('Full Name').fill(name)
        email=tag+run+'@example.test'
        page.get_by_label('Email Address').fill(email)
        page.get_by_label('Password').fill(password)
        page.get_by_role('button',name='Create Account',exact=True).click()
        expect(page.get_by_role('heading',name='Verify Your Email')).to_be_visible()
        entries=[json.loads(line) for line in (data_dir/'test-email.jsonl').read_text().splitlines()]
        otp=next(x['code'] for x in reversed(entries) if x['email']==email)
        page.get_by_label('Verification Code').fill(otp)
        page.get_by_role('button',name='Verify Email',exact=True).click()
        expect(page.get_by_role('heading',name='Set Up Multi-Factor Authentication')).to_be_visible()
        key=page.locator('.setup-key code').inner_text()
        page.get_by_label('Verification Code').fill(current_totp(key))
        page.get_by_role('button',name='Enable MFA',exact=True).click()
        expect(page.get_by_role('heading',name='Save Your Recovery Codes')).to_be_visible()
        recovery[tag]=page.locator('.recovery-grid code').first.inner_text()
        page.get_by_label('I have saved my recovery codes.').check()
        page.get_by_role('button',name='Continue',exact=True).click()
        expect(page.get_by_role('heading',name='Personal Task Progress',exact=True)).to_be_visible()
    a.goto(base);a.screenshot(path=str(out/'00-login.png'))
    for page,name,tag in [(a,'Test Owner','owner'),(b,'Test Member','member'),(c,'Test Teammate','teammate')]:
        register(page,name,tag)
    assert 'linear-gradient' in a.locator('.dashboard-welcome').evaluate('(el) => getComputedStyle(el).backgroundImage')
    for selector in ('.analytics-ring','.project-distribution','.deadline-columns','.request-comparison'):
        expect(a.locator(selector)).to_be_visible()
    a.screenshot(path=str(out/'00-account-dashboard.png'))
    a.get_by_role('button',name='New Project',exact=True).click()
    a.get_by_label('Workspace Name').fill('Test Workspace '+run)
    a.get_by_role('button',name='Create Workspace',exact=True).click()
    expect(a.get_by_role('heading',name='Personal Progress')).to_be_visible()
    a.get_by_role('button',name='Invite',exact=True).click()
    code=a.locator('.large-invite span').inner_text()
    a.get_by_role('button',name='Done',exact=True).click()
    for page in (b,c):
        page.get_by_role('button',name='Join Project',exact=True).click()
        page.get_by_label('Invitation Code').fill(code)
        page.get_by_role('button',name='Request to Join',exact=True).click()
        page.get_by_role('button',name='Join Requests',exact=True).click()
        expect(page.get_by_text('Awaiting approval',exact=True)).to_be_visible()
    a.get_by_role('button',name='Join Requests',exact=True).click()
    for i in range(2):
        a.get_by_role('button',name='Accept',exact=True).first.click()
    a.get_by_role('button',name='My Projects',exact=True).click()
    a.locator('.project-tile').first.click()
    # The sidebar must not shrink the project list below its real content.
    # Add test-only workspaces via the authorized local session, then open My Projects and the original project again.
    for i in range(6):
        response=a.request.post(base+'/api/spaces',data={'name':f'Layout Test {i} With A Long Project Name','description':'Layout regression'})
        assert response.ok, response.text()
    a.get_by_role('button',name='My Projects',exact=True).click()
    expect(a.locator('.project-tile')).to_have_count(7,timeout=10000)
    a.locator('.project-tile').filter(has_text='Test Workspace '+run).click()
    expect(a.get_by_role('heading',name='Personal Progress')).to_be_visible()
    for width,height in [(1440,900),(1200,620),(1000,500)]:
        a.set_viewport_size({'width':width,'height':height})
        layout=a.locator('.sidebar').evaluate('''(sidebar) => {
            const list=sidebar.querySelector('.workspace-list');
            const nav=sidebar.querySelector('.sidebar-workspace-nav');
            const heading=nav.querySelector('.nav-label');
            const last=list.lastElementChild;
            const scroll=sidebar.querySelector('.sidebar-scroll');
            return {gap:heading.getBoundingClientRect().top-last.getBoundingClientRect().bottom,
                listBottom:list.getBoundingClientRect().bottom,
                lastBottom:last.getBoundingClientRect().bottom,
                overflow:scroll.scrollHeight>scroll.clientHeight,
                viewportOverflow:document.documentElement.scrollWidth>innerWidth};
        }''')
        assert layout['gap']>=12, layout
        assert layout['lastBottom']<=layout['listBottom']+1, layout
        assert layout['overflow'], layout
        assert not layout['viewportOverflow'], layout
    a.set_viewport_size({'width':1440,'height':900})
    a.locator('.sidebar-workspace-nav').scroll_into_view_if_needed()
    a.screenshot(path=str(out/'01-sidebar-long-list.png'))
    for page in (b,c):
        page.get_by_role('button',name='My Projects',exact=True).click()
        expect(page.locator('.project-tile')).to_have_count(1,timeout=10000)
        page.locator('.project-tile').first.click()
        expect(page.get_by_role('heading',name='Personal Progress')).to_be_visible()
    expect(b.locator('nav').get_by_role('button',name='Security Center')).to_have_count(0)
    expect(a.locator('.refreshed-members')).to_have_count(0)
    a.get_by_role('button',name='Show Team Members').click()
    expect(a.get_by_role('heading',name='Team Members')).to_be_visible()
    a.get_by_role('button',name='Collapse Team Members').click()
    expect(a.locator('.refreshed-members')).to_have_count(0)
    a.get_by_role('button',name='Messages',exact=True).click()
    a.get_by_role('textbox',name='Message').fill('Secure collaboration check')
    a.get_by_role('button',name='Send',exact=True).click()
    expect(b.locator('.unread-count')).to_have_text('1',timeout=10000)
    b.get_by_role('button',name='Messages',exact=True).click()
    expect(b.get_by_text('Secure collaboration check',exact=True)).to_be_visible(timeout=10000)
    a.get_by_role('button',name='Messages',exact=True).click();b.get_by_role('button',name='Messages',exact=True).click()
    a.locator('nav').get_by_role('button',name='Task Board').click();b.locator('nav').get_by_role('button',name='Task Board').click()
    assert 'linear-gradient' in a.locator('.page-heading').evaluate('(el) => getComputedStyle(el).backgroundImage')
    assert len(set(a.locator('.kanban-column').evaluate_all('(els) => els.map(el => getComputedStyle(el).backgroundColor)')))==3
    a.screenshot(path=str(out/'02-empty-task-board.png'))
    a.get_by_role('button',name='New Task').click()
    a.get_by_label('Task Title').fill('Owner Task')
    a.get_by_role('button',name='Save',exact=True).click()
    expect(a.get_by_role('button',name='Owner Task',exact=True)).to_be_visible()
    a.get_by_role('button',name='New Task').click()
    a.get_by_label('Task Title').fill('Member Task')
    a.get_by_label('Assign To').select_option(label='Test Member')
    a.get_by_role('button',name='Save',exact=True).click()
    expect(b.get_by_role('button',name='Member Task',exact=True)).to_be_visible(timeout=10000)
    expect(a.get_by_role('button',name='Member Task',exact=True)).to_have_count(0)
    expect(b.get_by_role('button',name='Owner Task',exact=True)).to_have_count(0)
    a.get_by_role('button',name='Team Tasks').click()
    expect(a.get_by_role('button',name='Member Task',exact=True)).to_be_visible()
    expect(a.get_by_role('heading',name='Progress by Member')).to_be_visible()
    b.get_by_label('Move Member Task').select_option('done')
    expect(a.get_by_label('Move Member Task')).to_have_value('done',timeout=10000)
    a.screenshot(path=str(out/'02-team-tasks.png'))
    a.locator('nav').get_by_role('button',name='Dashboard',exact=True).click()
    a.screenshot(path=str(out/'01-dashboard.png'))
    # Group call: each invited user explicitly accepts; verify peer media tracks.
    a.get_by_role('button',name='Messages',exact=True).click()
    expect(a.get_by_role('button',name='Group Video Call',exact=True)).to_be_enabled(timeout=10000)
    a.get_by_role('button',name='Group Video Call').click()
    for page in (b,c):
        expect(page.get_by_text('Incoming Group Video Call',exact=True)).to_be_visible(timeout=10000)
        page.get_by_role('button',name='Accept',exact=True).click()
    for page in (a,b,c):
        expect(page.locator('.call-tile')).to_have_count(3,timeout=10000)
        for i in range(80):
            ready=page.evaluate("() => [...document.querySelectorAll('.call-tile:not(.self) video')].filter(v => v.srcObject?.getVideoTracks().length).length")
            if ready==2:break
            page.wait_for_timeout(250)
        else:raise AssertionError("Two remote tracks were not established")
        if os.environ.get('REQUIRE_MEDIA')=='1':
            expect(page.get_by_text('2 Connected · 3 In Call',exact=True)).to_be_visible(timeout=35000)
    a.screenshot(path=str(out/'03-group-video.png'))
    a.get_by_title('Leave Call').click()
    expect(b.locator('.call-tile')).to_have_count(2,timeout=10000)
    b.get_by_title('Leave Call').click()
    expect(c.get_by_role('dialog',name='Team Call')).to_have_count(0,timeout=10000)
    a.get_by_role('button',name='Messages',exact=True).click()
    # Existing file and security features.
    a.locator('nav').get_by_role('button',name='Files',exact=True).click();b.locator('nav').get_by_role('button',name='Files',exact=True).click()
    a.locator('input[type=file]').set_input_files({'name':'security-proof.txt','mimeType':'text/plain','buffer':b'original verified file'})
    expect(b.get_by_text('security-proof.txt',exact=True)).to_be_visible(timeout=10000)
    a.get_by_title('History security-proof.txt').click()
    expect(a.get_by_role('heading',name='File Version History')).to_be_visible()
    a.get_by_role('dialog').locator('input[type=file]').set_input_files({'name':'security-v2.txt','mimeType':'text/plain','buffer':b'revised verified file'})
    expect(a.get_by_text('v2 · Current',exact=True)).to_be_visible(timeout=10000)
    a.get_by_role('button',name='Done',exact=True).click()
    with b.expect_download() as downloaded:b.get_by_title('Download security-proof.txt').click()
    assert Path(downloaded.value.path()).read_bytes()==b'revised verified file'
    a.locator('nav').get_by_role('button',name='Security Center').click()
    expect(a.get_by_role('heading',name='Security Center')).to_be_visible()
    if a.get_by_role('tab',name='Integrity Lab').count():
        a.get_by_role('tab',name='Integrity Lab').click()
        a.get_by_role('button',name='Create Test File').click()
        expect(a.get_by_text('integrity-lab-sample.txt',exact=True)).to_be_visible(timeout=10000)
        a.get_by_role('tab',name='Recovery').click()
        a.get_by_role('button',name='Create Backup').click()
        expect(a.get_by_text('integrity-lab-sample.txt',exact=True)).to_be_visible(timeout=10000)
        a.get_by_role('tab',name='Integrity Lab').click();a.get_by_role('button',name='Simulate Modification',exact=True).click()
        a.get_by_role('button',name='Run Integrity Scan').click()
        expect(a.get_by_text('Mismatch',exact=True)).to_be_visible(timeout=10000)
        b.get_by_title('Download integrity-lab-sample.txt').click()
        expect(b.get_by_role('status')).to_contain_text('Download blocked',timeout=10000)
        a.get_by_role('tab',name='Recovery').click()
        a.locator('.backup-item').filter(has_text='integrity-lab-sample.txt').get_by_role('button',name='Restore',exact=True).click()
        expect(a.get_by_role('status')).to_contain_text('Verified backup restored',timeout=10000)
    assert 'linear-gradient' in a.locator('.security-heading').evaluate('(el) => getComputedStyle(el).backgroundImage')
    a.screenshot(path=str(out/'04-security.png'))
    mobile=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    # Use a normal login to check the existing test owner's responsive dashboard.
    m=mobile.new_page();m.goto(base)
    m.get_by_label('Email Address').fill('owner'+run+'@example.test')
    m.get_by_label('Password').fill(password)
    m.get_by_role('button',name='Sign In',exact=True).click()
    expect(m.get_by_role('heading',name='Multi-Factor Authentication')).to_be_visible()
    m.get_by_label('Authentication or Recovery Code').fill(recovery['owner'])
    m.get_by_role('button',name='Sign In',exact=True).click()
    expect(m.get_by_role('heading',name='Personal Task Progress',exact=True)).to_be_visible()
    assert m.evaluate('document.documentElement.scrollWidth')<=390
    m.screenshot(path=str(out/'05-mobile.png'),full_page=True)
    m.get_by_role('button',name='Open Menu').click()
    m.get_by_role('button',name='My Projects',exact=True).click()
    m.locator('.project-tile').filter(has_text='Test Workspace '+run).click()
    expect(m.get_by_role('heading',name='Personal Progress')).to_be_visible()
    m.get_by_role('button',name='Open Menu').click()
    layout=m.locator('.sidebar').evaluate('''(sidebar) => {
        const list=sidebar.querySelector('.workspace-list'), heading=sidebar.querySelector('.sidebar-workspace-nav .nav-label');
        return {gap:heading.getBoundingClientRect().top-list.lastElementChild.getBoundingClientRect().bottom,
            overflow:sidebar.querySelector('.sidebar-scroll').scrollHeight>sidebar.querySelector('.sidebar-scroll').clientHeight};
    }''')
    assert layout['gap']>=12 and layout['overflow'],layout
    m.locator('.sidebar-workspace-nav').scroll_into_view_if_needed()
    m.screenshot(path=str(out/'06-mobile-sidebar.png'))
    assert not errors,errors
    print('PASS: new registration, dashboard, scoped task board, collapsible members and dock, three-person video signaling/remote track setup, host departure, file and owner security workflows, mobile layout. ICE-connected state is asserted only if REQUIRE_MEDIA=1.')
    browser.close()
