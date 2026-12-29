'use strict';
(() => {
  const menu=document.querySelector('.oa-menu'),nav=document.querySelector('#workspace-nav'),exit=document.querySelector('#workspace-exit'),phone=matchMedia('(max-width: 860px)');
  if(menu&&nav&&exit){
    const expand=open=>{menu.hidden=!phone.matches;nav.hidden=!open;exit.hidden=!open;menu.setAttribute('aria-expanded',String(open));};
    expand(!phone.matches);
    menu.addEventListener('click',()=>expand(nav.hidden));
    phone.addEventListener('change',()=>expand(!phone.matches));
    document.addEventListener('keydown',e=>{if(phone.matches&&!nav.hidden&&e.key==='Escape'){expand(false);menu.focus();}});
  }
  const form=document.querySelector('#oa-layout-form'), grid=document.querySelector('#oa-grid');
  if(!form||!grid)return;
  const editor=document.querySelector('#oa-editor'),status=document.querySelector('#oa-status'),save=document.querySelector('#oa-save');
  const presets=JSON.parse(form.dataset.presets);
  const rows=new Map([...editor.querySelectorAll('[data-editor-widget]')].map(row=>[row.dataset.editorWidget,row]));
  const panels=new Map([...grid.querySelectorAll('[data-widget]')].map(panel=>[panel.dataset.widget,panel]));
  let state=[...rows].map(([id,row])=>({id,enabled:row.querySelector('[data-toggle]').checked,format:row.querySelector('[data-format]').value,width:row.querySelector('[data-width]').value}));
  const refresh=(changed=true)=>{
    state.forEach((w,i)=>{
      const row=rows.get(w.id),panel=panels.get(w.id);
      editor.append(row);grid.append(panel);
      row.querySelector('[data-toggle]').checked=w.enabled;
      row.querySelector('[data-format]').value=w.format;
      row.querySelector('[data-width]').value=w.width;
      row.querySelector('[data-move="up"]').disabled=i===0;
      row.querySelector('[data-move="down"]').disabled=i===state.length-1;
      panel.hidden=!w.enabled;panel.dataset.size=w.width;
      panel.querySelectorAll('[data-view-format]').forEach(v=>v.hidden=v.dataset.viewFormat!==w.format);
    });
    const widgets=state.filter(w=>w.enabled).map(({id,format,width})=>({id,format,width}));
    form.elements.layout.value=JSON.stringify({version:1,widgets});save.disabled=!widgets.length;
    if(changed)status.textContent=widgets.length?'Preview updated — save to sync across devices.':'Select at least one widget.';
  };
  editor.addEventListener('change',e=>{
    const row=e.target.closest('[data-editor-widget]');if(!row)return;
    const w=state.find(w=>w.id===row.dataset.editorWidget);
    if(e.target.matches('[data-toggle]'))w.enabled=e.target.checked;
    else if(e.target.matches('[data-format]'))w.format=e.target.value;
    else if(e.target.matches('[data-width]'))w.width=e.target.value;
    refresh();
  });
  editor.addEventListener('click',e=>{
    const b=e.target.closest('[data-move]');if(!b)return;
    const i=state.findIndex(w=>w.id===b.closest('[data-editor-widget]').dataset.editorWidget),j=i+(b.dataset.move==='up'?-1:1);
    if(j>=0&&j<state.length){[state[i],state[j]]=[state[j],state[i]];refresh();b.focus();}
  });
  document.querySelector('#oa-apply').addEventListener('click',()=>{
    const chosen=presets[document.querySelector('#oa-preset').value].widgets;
    state=[...chosen.map(w=>({...w,enabled:true})),...state.filter(w=>!chosen.some(x=>x.id===w.id)).map(w=>({...w,enabled:false}))];refresh();
  });
  refresh(false);form.hidden=false;
})();
