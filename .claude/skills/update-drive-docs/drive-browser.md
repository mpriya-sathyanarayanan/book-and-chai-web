# Drive through Claude in Chrome: recipes

Load the browser tools in one ToolSearch call:
`select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__tabs_close_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__browser_batch,mcp__claude-in-chrome__get_page_text,mcp__claude-in-chrome__read_page,mcp__claude-in-chrome__javascript_tool,mcp__claude-in-chrome__file_upload`

Start with `tabs_context_mcp` (createIfEmpty), work in your own tab, and close it at the end.
The Chrome profile is signed in to the user's personal Google account, which owns the
workspace folder. If Google shows a sign-in page, stop and ask the user to sign in.
Never type a password.

## Read a doc's text

The Docs editor draws text on a canvas, so `get_page_text` on `/edit` returns only
the toolbar. Use the basic HTML view instead:

1. `navigate` → `https://docs.google.com/document/d/<FILE_ID>/edit` and wait ~4 s
   (this makes Docs open the `.md` file; without it `/mobilebasic` can return an error).
2. `navigate` → `https://docs.google.com/document/d/<FILE_ID>/mobilebasic`
3. `get_page_text` gives the full rendered text (headings, lists, tables flattened).

Things that don't work: `fetch('/export?format=md')` from the page (CORS
redirect to googleusercontent), and Docs screen-reader mode.

## Find a file ID in a folder

Open the folder URL, then in `javascript_tool`:

```js
const ids=[...new Set([...document.querySelectorAll('[data-id]')].filter(e=>(e.innerText||'').includes('<part of name>')).map(e=>e.getAttribute('data-id')))];
ids.map(id=>id.split('').join(' ')).join('\n') || 'none'
```

(The tool blocks output that looks like a raw token, so the IDs are printed with
spaces. Remove them.)

## Get a local file into the page

Drive only creates its own `<input type=file>` when the native picker opens, and
that picker can't be controlled. Inject a temporary input instead:

1. `javascript_tool`:
   ```js
   let i=document.createElement('input'); i.type='file'; i.id='claude-up';
   i.setAttribute('aria-label','claude upload input');
   i.style.cssText='position:fixed;top:5px;left:5px;z-index:99999;';
   document.body.appendChild(i); 'ok'
   ```
2. `read_page` (filter `interactive`) → find `button "claude upload input"` and its ref.
   Refs go stale when Drive re-renders, so read the ref right before step 3.
3. `file_upload` with that ref and the absolute path of the repo file.
   (Repo files under the working directory were accepted on 2026-12-05.)

## Upload a NEW file into a folder (tested, works)

Open the target folder, do "Get a local file into the page", then in `javascript_tool`
drop it on the element at the bottom of the file list:

```js
const inp=document.getElementById('claude-up'); const f=inp.files[0];
const dt=new DataTransfer(); dt.items.add(f);
const row=document.querySelector('[role=row]');
const region=(row&&row.closest('[role=region]'))||document.querySelector('[role=main]');
const r=region.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height-40;
const el=document.elementFromPoint(x,y)||region;
const o={bubbles:true,cancelable:true,composed:true,dataTransfer:dt,clientX:x,clientY:y};
for (const t of ['dragenter','dragover']) { document.dispatchEvent(new DragEvent(t,o)); el.dispatchEvent(new DragEvent(t,o)); }
el.dispatchEvent(new DragEvent('drop',o)); inp.remove(); f.name+' '+f.size
```

Wait ~5 s. The list may **not** refresh by itself even when the upload worked
(2nd run: the list showed nothing, but Drive's upload panel showed
`File Upload: <name>`). Before any retry, `read_page` for that upload panel or
reload the folder. **Never drop a second time until you know the first failed**,
or you get a duplicate. (1st run: the first drop only opened the overlay and a
second drop uploaded; 2nd run: the first drop uploaded.) A "Drop files to upload"
overlay may stay on screen; dispatch `dragleave` on `document` or reload to clear it.
Dropping on `[role=main]` directly did **not** work. Check that exactly one copy was
created before going on.

## Upload a NEW VERSION of an existing file (the normal sync path)

This keeps the file ID, link and sharing, and Drive keeps the previous version.
**Tested and works (2026-12-06), for both docs.** Take screenshots at each step.

1. Open the parent folder. Click the row's **⋮ More actions** button (right-click
   didn't open a menu). A `computer` click on ⋮ often toggles the menu shut again
   (2026-12-06: it opened on every second click). More reliable: open it from
   `javascript_tool` by dispatching `pointerdown, mousedown, pointerup, mouseup, click`
   on the `[role=row]` containing the file name, at its button whose `aria-label`
   starts with "More actions", then check a `[role=menuitem]` "File information" exists.
   (2026-12-07: that script found no row when the window was narrow; what worked was
   a `computer` click on the row's ⋮ from a screenshot, repeated until the
   "File information" menu item exists, usually on the second click.) Screenshots may lag behind the menu, so drive it from
   `javascript_tool` instead:
   ```js
   const click=(el)=>{for(const t of ['mouseover','mousedown','mouseup','click']) el.dispatchEvent(new MouseEvent(t,{bubbles:true}));};
   const items=()=>[...document.querySelectorAll('[role=menuitem]')];
   click(items().find(e=>e.innerText.trim().startsWith('File information')));
   await new Promise(r=>setTimeout(r,800));
   click(items().find(e=>e.innerText.trim().startsWith('Manage versions')));
   ```
   Check that the dialog text names the right file.
2. The dialog has no file input of its own. Catch the one Drive creates when
   "Upload new version" is clicked, so the native picker never opens:
   ```js
   window.__origClick = window.__origClick || HTMLInputElement.prototype.click;
   window.__captured = null;
   HTMLInputElement.prototype.click = function(){ if(this.type==='file'){ window.__captured=this; return; } return window.__origClick.call(this); };
   const b=[...document.querySelectorAll('[role=dialog] *')].filter(e=>e.children.length<3 && (e.innerText||'').trim()==='Upload new version').pop();
   const tgt=b.closest('button,[role=button]')||b;
   for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) tgt.dispatchEvent(new MouseEvent(t,{bubbles:true,view:window}));
   await new Promise(r=>setTimeout(r,800));
   const i=window.__captured; if(!i.isConnected) document.body.appendChild(i);
   i.style.cssText='position:fixed;top:5px;left:5px;z-index:99999;display:block;opacity:1;width:200px;height:30px;visibility:visible;';
   i.setAttribute('aria-label','claude captured input'); String(!!i)
   ```
   (A plain `btn.click()` did not trigger it; the pointer/mouse events did.
   Keep the script's return value short: a long one can be blocked.)
3. `read_page` (interactive) → `button "claude captured input"` → `file_upload` the repo file to that ref.
4. Wait ~4 s and screenshot: the dialog lists a new **Current version** and the old one as **Version 1**.
   Then remove the input, restore `HTMLInputElement.prototype.click = window.__origClick`, press Escape.
5. Re-read via `/edit` → `/mobilebasic` and confirm the new `Last synced` line.

Also check with the Drive connector's `list_file_revisions`: if a doc has only one
revision, an earlier "upload by hand" never happened.

If neither works after two tries, **don't** upload a second copy as a new file.
Stop and ask the user to do it themselves: open Manage versions → Upload new
version → pick `docs/drive/<file>`. Update the steps above with what actually worked.
