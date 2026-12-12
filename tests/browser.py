"""Run inside firebase emulators:exec (see README). Requires Python Playwright and Chromium."""
import asyncio, functools, http.server, os, threading
from pathlib import Path
from playwright.async_api import async_playwright, expect

async def main():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory='public')
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/'
    async with async_playwright() as engine:
        browser = await engine.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None, args=['--no-sandbox'])
        host = await browser.new_context(viewport={'width':360,'height':800},permissions=['clipboard-read','clipboard-write'])
        guest = await browser.new_context(viewport={'width':390,'height':844})
        a,b = await asyncio.gather(host.new_page(),guest.new_page())
        for page in (a,b):
            page.set_default_timeout(15000)
            page.on('pageerror', lambda err: print('PAGE ERROR',err,flush=True))
        async def click(p,label):
            await p.get_by_role('button',name=label,exact=True).click()
        async def new_trip(p,name,people):
            await click(p,'＋ 新しい旅行を作成')
            await p.get_by_label('旅行・イベント名').fill(name)
            await p.get_by_label('参加者名（1行に1人、先頭があなた）').fill('\n'.join(people))
            await click(p,'旅行を作成')
            await expect(p.locator('#entry')).to_be_visible()
        async def spend(p,amount,detail):
            await p.get_by_label('金額（円）').fill(str(amount))
            await p.get_by_label('支出内容').fill(detail)
            await click(p,'支出を登録')
        await a.goto(url)
        await expect(a.locator('#status')).to_have_text('接続済み')
        people=['幹事','同行者'+'長い名前'*20]+['参加者'+str(i) for i in range(3,13)]
        await new_trip(a,'ブラウザー検証旅行',people)
        await click(a,'設定')
        # Name order comes from Firestore maps.
        row=a.locator('.item').filter(has=a.get_by_text(people[1],exact=True))
        await row.get_by_role('button',name='個別招待リンク').click()
        link=await a.locator('dialog[open] textarea[readonly]').input_value()
        await click(a,'閉じる')
        await b.goto(link)
        await click(b,'この名前で参加')
        await expect(b.locator('#entry')).to_be_visible()
        await click(a,'支出登録')
        await asyncio.gather(spend(a,50001,'宿泊'+'あ'*150),spend(b,12000,'夕食'))
        for p in (a,b):
            await click(p,'明細・集計')
            await expect(p.locator('.sum')).to_have_text('62,001円')
            assert await p.evaluate('document.documentElement.scrollWidth <= innerWidth')
        await b.close()
        b=await guest.new_page()
        await b.goto(url)
        await expect(b.locator('#who')).to_contain_text(people[1])
        await expect(b.locator('#entry')).to_be_visible()
        await guest.set_offline(True)
        await spend(b,500,'オフライン入力')
        await expect(b.locator('#status')).to_contain_text('未送信 1件')
        await guest.set_offline(False)
        await expect(a.locator('.sum')).to_have_text('62,501円')
        await asyncio.gather(click(a,'精算'),click(b,'精算'))
        await asyncio.gather(*[p.get_by_role('button',name='送金済みにする').first.click() for p in (a,b)])
        await asyncio.gather(click(a,'送金済みとして記録'),click(b,'送金済みとして記録'))
        for p in (a,b):
            await expect(p.get_by_role('button',name='取消',exact=True)).to_have_count(1)
        for p in (a,b):
            if await p.locator('dialog[open]').count():
                await expect(p.locator('#dialogError')).not_to_have_text('')
                await click(p,'閉じる')
        await expect(a.get_by_role('button',name='取消',exact=True)).to_be_visible()
        await click(a,'取消')
        await click(a,'取り消す')
        await expect(a.get_by_text('取消済',exact=False).first).to_be_visible()
        await click(a,'精算結果をコピー')
        assert '62,501円' in await a.evaluate('navigator.clipboard.readText()')
        for label in ['支出明細','参加者別集計','精算結果','精算履歴']:
            async with a.expect_download() as dl:
                await click(a,label+' CSV')
            assert Path(await (await dl.value).path()).read_bytes().startswith(b'\xef\xbb\xbf')
        await click(a,'明細・集計')
        record=a.locator('.item').filter(has=a.get_by_text('夕食　12,000円',exact=True))
        await record.get_by_role('button',name='修正').click()
        await a.locator('dialog').get_by_label('金額（円）').fill('3000')
        await click(a,'全員解除')
        await a.locator('dialog').get_by_label('幹事',exact=True).check()
        await click(a,'保存')
        await expect(a.locator('.sum')).to_have_text('53,501円')
        await a.locator('.item').filter(has=a.get_by_text('夕食　3,000円',exact=True)).get_by_role('button',name='削除').click()
        await click(a,'削除する')
        await expect(a.locator('.sum')).to_have_text('50,501円')
        await click(a,'設定')
        await click(a,'参加者を追加')
        await a.get_by_label('参加者名',exact=True).fill('途中参加')
        await click(a,'保存')
        await expect(a.get_by_text('途中参加',exact=True)).to_be_visible()
        await click(a,'アーカイブする')
        await click(a,'保存')
        await expect(a.locator('#who')).to_contain_text('アーカイブ済み')
        await click(a,'旅行一覧に戻る')
        await new_trip(a,'2件目',['甲','乙'])
        await a.set_viewport_size({'width':1280,'height':800})
        await click(a,'明細・集計')
        await expect(a.locator('.sum')).to_have_text('0円')
        await browser.close()
        print('PASS two independent Chromium profiles; concurrent sync, offline, CRUD, settlement, CSV, clipboard, archive, narrow and desktop layouts',flush=True)
    server.shutdown()

asyncio.run(main())
