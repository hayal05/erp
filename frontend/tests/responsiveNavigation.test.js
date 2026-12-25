import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import {
  MANAGEMENT_DRAWER_QUERY, PORTAL_DESKTOP_QUERY, suppressDrawerBackground,
  activateNavigationDrawer, nearestHorizontalOffset, revealActivePortalTab,
  resetPortalScroll,
} from '../src/components/responsiveNavigation.js';

test('drawer isolates the other shell regions and restores prior inert state',()=>{
  const header={inert:false}, main={inert:true}, drawer={inert:false}, scrim={inert:false}, audit={inert:false};
  const shell={children:[header,drawer,scrim,main,audit]};
  const restore=suppressDrawerBackground(shell,drawer,scrim);
  assert.deepEqual(shell.children.map(n=>n.inert),[true,false,false,true,true]);
  restore();
  assert.deepEqual(shell.children.map(n=>n.inert),[false,false,false,true,false]);
});

test('open drawer moves focus inside, wraps Tab, closes with Escape and restores focus',()=>{
  const listeners=new Map();
  const doc={
    activeElement:null,
    addEventListener(key,fn){listeners.set(key,fn);},
    removeEventListener(key,fn){assert.equal(listeners.get(key),fn);listeners.delete(key);},
  };
  const node=({visible=true,tabIndex=0}={})=>({
    inert:false,tabIndex,getClientRects:()=>visible?[{}]:[],
    focus(){doc.activeElement=this;},
  });
  const trigger=node(), main=node(), scrim=node(), first=node(), last=node(), hidden=node({visible:false}), skipped=node({tabIndex:-1});
  const drawer={...node(),scrollTop:200,contains:target=>[drawer,first,last,hidden,skipped].includes(target),
    querySelectorAll:()=>[first,hidden,skipped,last]};
  const shell={children:[trigger,main,drawer,scrim],isConnected:true};
  trigger.focus();
  let closed=0;
  const close=activateNavigationDrawer({shell,drawer,scrim,doc,onClose:()=>closed++,restoreFocus:()=>main});
  assert.equal(doc.activeElement,first);
  assert.equal(drawer.scrollTop,0,'reopening the drawer exposes the close action');
  assert.equal(trigger.inert,true);
  const key=(key,shiftKey=false)=>{const e={key,shiftKey,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;}};listeners.get('keydown')(e);return e;};
  assert.equal(key('Tab',true).defaultPrevented,true);
  assert.equal(doc.activeElement,last);
  assert.equal(key('Tab').defaultPrevented,true);
  assert.equal(doc.activeElement,first);
  assert.equal(key('Tab').defaultPrevented,false,'interior native Tab is not overridden');
  trigger.focus();listeners.get('focusin')({target:trigger});
  assert.equal(doc.activeElement,first,'focus cannot escape to covered header');
  assert.equal(key('Escape').stopped,true);
  assert.equal(closed,1);
  close();
  assert.equal(listeners.size,0);
  assert.equal(trigger.inert,false);
  assert.equal(main.inert,false);
  assert.equal(doc.activeElement,main,'navigation may restore focus to the new page');
});

test('drawer cleanup does not steal focus when its shell is unmounted',()=>{
  const drawer={querySelectorAll:()=>[],focus(){},contains:()=>false}, bg={inert:false};
  const doc={addEventListener(){},removeEventListener(){}};
  const shell={children:[drawer,bg],isConnected:false};
  const close=activateNavigationDrawer({shell,drawer,doc,onClose(){},restoreFocus:()=>{throw Error('detached shell must not receive focus');}});
  close();
  assert.equal(bg.inert,false);
});

test('portal tab scrolling moves only enough to reveal an off-screen item',()=>{
  assert.equal(nearestHorizontalOffset(0,300,60,120),0);
  assert.equal(nearestHorizontalOffset(0,300,280,356),56);
  assert.equal(nearestHorizontalOffset(25,325,0,76),-25);
  assert.equal(nearestHorizontalOffset(20,100,0,180),-20);
  assert.equal(nearestHorizontalOffset(10,10,0,50),0);
  const nav={clientWidth:300,scrollWidth:532,scrollLeft:0,getBoundingClientRect:()=>({left:10,right:310}),
    querySelector:()=>({getBoundingClientRect:()=>({left:390,right:466})})};
  revealActivePortalTab(nav);
  assert.equal(nav.scrollLeft,156);
  nav.scrollWidth=nav.clientWidth;
  revealActivePortalTab(nav);
  assert.equal(nav.scrollLeft,156);
});

test('portal navigations reset the actual scroll owner according to the desktop media policy',()=>{
  const calls=[];
  const main={scrollTo:(...args)=>calls.push(['pane',...args])};
  let desktop=true;
  const viewport={matchMedia:query=>{assert.equal(query,PORTAL_DESKTOP_QUERY);return {matches:desktop};},
    scrollTo:(...args)=>calls.push(['document',...args])};
  resetPortalScroll(main,viewport);
  desktop=false;
  resetPortalScroll(main,viewport);
  assert.deepEqual(calls,[['pane',0,0],['document',0,0]]);
});

test('responsive safeguards are screen-only and media queries match navigation policy',()=>{
  const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
  const rules=(selector,at,params)=>{
    let found;
    css.walkRules(selector,rule=>{if(rule.parent.type==='atrule'&&rule.parent.name===at&&rule.parent.params===params)found=rule;});
    assert.ok(found,selector+' in '+params);
    return Object.fromEntries(found.nodes.filter(n=>n.type==='decl').map(n=>[n.prop,n.value]));
  };
  assert.equal(rules('.sidebar.open .drawer-close','media','screen and '+MANAGEMENT_DRAWER_QUERY).display,'inline-flex');
  assert.equal(rules('.drawer-close','media','screen').display,'none');
  assert.equal(rules('.content, .portal-content','media','screen').container,'workspace-content / inline-size');
  assert.equal(rules('.form-grid, .position-name-row, .picker','container','dialog-content (max-width: 380px)')['grid-template-columns'],'minmax(0, 1fr)');
  assert.match(rules('.modal','media','screen')['max-height'],/env\(safe-area-inset-bottom\)/);
  assert.equal(rules('html:has(.portal-shell)','media',PORTAL_DESKTOP_QUERY)['scroll-padding-block'],'0');
});

test('mobile portal navigation keeps all tabs in one horizontally scrolling row as sections are added',()=>{
 const css=postcss.parse(readFileSync(new URL('../src/styles.css',import.meta.url),'utf8'));
 const rule=css.nodes.find(n=>n.type==='rule'&&n.selector==='.portal-tabs');
 const decls=Object.fromEntries(rule.nodes.filter(n=>n.type==='decl').map(n=>[n.prop,n.value]));
 assert.equal(decls['grid-auto-flow'],'column');
 assert.equal(decls['grid-auto-columns'],'minmax(76px, 1fr)');
 assert.equal(decls['overflow-x'],'auto');
 assert.ok(!decls['grid-template-columns']);
});
