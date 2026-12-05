import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame, readSave, restore, save } from '../state';
import { answerVisit, applyFertilizer, areaWork, attend, buySeed, deposit, dispatch, later, night, propose, season, siteWork, siteWorkDetailed, upgradeTool, validateRule } from '../game';
import { activeErrand, advanceErrand, assign, contextFor, defaultPlan, errandOffer, inspect, knows, record, showTo, story, testimony } from '../story';
import { chargeSites, clearLine, FARM_TILE, mapWalkable, neighborSites, route, tileAt, tileCenter } from '../map';
import { farmPerception, residentPrompt, type Models } from '../ai';
import { importPluginJson, listNpcPluginActions, pluginPerception, runPluginAction, togglePlugin, validatePluginSpec } from '../plugins';
import { compileDialogueToPlugin } from '../pluginHarness';

test('序章在冬末开场，搬开竹筐后两条调查路线均可追溯',()=>{
  const s=newGame();
  assert.equal(season(s),3);
  assert.equal(inspect(s,'player','round_table','storage',[508,308]).status,'unreachable');
  assert.equal(inspect(s,'player','bamboo_basket','storage',[353,291]).status,'cleared');
  assert.equal(inspect(s,'player','round_table','storage',[508,308]).status,'found');
  assert.ok(knows(s,'player','note'));
  assert.equal(errandOffer(s,'fisher'),undefined);
  assert.equal(showTo(s,'fisher','note'),true);
  assert.ok(errandOffer(s,'fisher'));
  const direct=structuredClone(s);
  assert.equal(inspect(direct,'player','ferry_ledger','market',[840,358]).status,'found');
  assert.equal(contextFor(direct,'mother').evidence.crossing,undefined);
  showTo(direct,'mother','crossing');
  assert.equal(testimony(direct).some(r=>r.clue==='crossing'),true);
  assign(s,'fisher',defaultPlan());
  s.zone='market';s.minutes=735;
  advanceErrand(s,[840,358]);advanceErrand(s,[840,358]);advanceErrand(s,[840,358]);
  assert.equal(activeErrand(s)?.status,'waiting');
  assert.equal(activeErrand(s)?.minute,900);
  const restored=readSave(JSON.stringify(s));
  restored.minutes=900;
  for(let i=0;i<4;i++)advanceErrand(restored,[840,358]);
  assert.equal(restored.chapter.knowledge.player.crossing.from,'fisher');
  assert.equal(activeErrand(restored),undefined);
});

test('开畦、种植、出货规则、修船和晚船结算',()=>{
  const s=newGame();
  assert.match(siteWork(s,0,'hoe'),/开好/);
  assert.match(siteWork(s,0,'seed'),/种下/);
  for(let i=0;i<2;i++){siteWork(s,0,'can');night(s);}
  assert.match(siteWork(s,0,'hand'),/收下/);
  s.boat_agreed=true;s.bag.wood=5;
  s.rules.wood=validateRule(s,{selector:'wood',action:'workshop',count:2});
  s.rules.vegetable=validateRule(s,{selector:'vegetable',action:'keep',count:1});
  deposit(s);
  assert.equal(dispatch(s).sent.wood,2);
  assert.equal(dispatch(s).kept.turnip,1);
  const before=s.coins,bill=night(s);
  assert.equal(s.coins-before,bill.coins);
  assert.equal(s.pantry.turnip,1);
  assert.equal(season(s),0);
});

test('只登记可执行邀约，赴约奖励只结算一次',()=>{
  const s=newGame();
  const invite={title:'吃一碗面',venue:'dock',kind:'meal',after_days:0,hour:7,minute:15,companions:['daughter']};
  assert.throws(()=>propose(s,'shop',invite));
  propose(s,'fisher',invite);
  const v=s.visits[0];
  assert.equal(answerVisit(s,v,true),'');
  later(s,15);s.zone='market';
  assert.equal(v.state,'候你');
  attend(s,v);attend(s,v);
  assert.equal(s.friendship.daughter,1);
  assert.equal(v.state,'赴约');
});

test('导入 v1 田格存档、导出后线索仍有效并可回退损坏主档',()=>{
  const legacy={...newGame(),version:1,plots:Array.from({length:6},()=>({item:'',age:0,wet:false}))};
  const migrated=readSave(JSON.stringify(legacy));
  assert.equal(migrated.plots[0].site,2);
  assert.equal(migrated.legacy_box,true);
  const data=new Map<string,string>();
  const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);}};
  record(migrated,'player','note',story.sources.round_table.name);
  save(storage,migrated);migrated.coins+=10;save(storage,migrated);
  data.set('whisperbrook.farm.v3','{');
  assert.match(restore(storage).notice,/备份/);
  assert.ok(knows(restore(storage).state,'player','note'));
});

test('场景寻路绕开井并保持移动点可通行',()=>{
  const s=newGame();s.zone='farm';
  const walk=mapWalkable(s), from:[number,number]=[479,217],to:[number,number]=[548,207];
  assert.equal(clearLine(from,to,walk),false);
  const path=route(from,to,walk);
  assert.ok(path.length>1);
  assert.ok(path.every((p,i)=>clearLine(i?path[i-1]:from,p,walk)));
});

test('星露谷方格田、任意工具一键收获、复收作物、肥料星级与洒水器自动化',()=>{
  const s=newGame();
  // Verify exact square 42x42 grid round-trip
  const [c0x,c0y]=tileCenter(0), [c1x,c1y]=tileCenter(1), [c13x,c13y]=tileCenter(13);
  assert.equal(c1x-c0x,FARM_TILE);
  assert.equal(c13y-c0y,FARM_TILE);
  assert.equal(c13x,c0x);
  assert.equal(tileAt([c0x,c0y]),0);
  assert.equal(tileAt([c13x,c13y]),13);

  // Move to Spring (day 4, calendar_offset 53 -> spring day 1) so broad bean can be planted
  s.day=4;
  assert.equal(season(s),0);

  // Upgrade hoe & can to tier 1 and verify 1x3 charged range work
  s.coins=80;s.bag.wood=12;
  assert.match(upgradeTool(s,'hoe'),/铜刃/);
  assert.match(upgradeTool(s,'can'),/铜制/);
  const sweep=chargeSites(0,[1,0],1);
  assert.deepEqual(sweep,[0,1,2]);
  const tillOut=areaWork(s,sweep,'hoe');
  assert.equal(tillOut.ok,true);
  assert.equal(s.plots.length,3);

  // Spread ash fertilizer on plot 0, plant regrowing broad bean, water 1x3 in one charge
  assert.equal(applyFertilizer(s,0,'ash').ok,true);
  s.crop='bean';s.seed_mode='seed';
  assert.equal(siteWorkDetailed(s,0,'seed').ok,true);
  const waterOut=areaWork(s,sweep,'can');
  assert.equal(waterOut.ok,true);
  assert.equal(s.plots[0].wet,true);

  // Grow 2 days (with a basic sprinkler at site 14 watering site 1 and site 13/15/27)
  const spOut=siteWorkDetailed(s,14,'hand','sprinkler_basic');
  assert.equal(spOut.ok,true);
  assert.deepEqual(neighborSites(14,'basic').sort((a,b)=>a-b),[1,13,15,27]);
  night(s);
  assert.equal(s.plots.find(p=>p.site===1)?.wet,true); // auto-watered at dawn by sprinkler!
  siteWorkDetailed(s,0,'can');
  night(s);

  // Harvest mature bean while holding HOE (one-click ergonomic harvest) with deterministic gold star roll
  const harv=siteWorkDetailed(s,0,'hoe',undefined,0.01);
  assert.equal(harv.ok,true);
  assert.equal(harv.action,'harvest');
  assert.equal(harv.quality,'gold');
  assert.equal(harv.regrew,true);
  assert.equal(s.plots.find(p=>p.site===0)?.item,'bean');
  assert.equal(s.plots.find(p=>p.site===0)?.regrowing,true);
  assert.equal(s.star_bag.gold.bean,3);

  // Deposit & verify gold-star shipping bonus coins
  s.bag.wood=0;
  deposit(s);
  const bill=dispatch(s);
  assert.equal(bill.star_bonus,Math.round(3*3*0.5));
  assert.equal(bill.coins,3*3+bill.star_bonus);

  // Verify AI perception layer exposes all new farming state cleanly
  const fp=farmPerception(s);
  assert.equal(fp.plots.tilled,3);
  assert.equal(fp.plots.regrowing_vines,1);
  assert.equal(fp.plots.fertilized_ash,1);
  assert.equal(fp.sprinklers.bamboo_cross_4,1);
  assert.equal(fp.quality_produce.box_gold['蚕豆'],3);
  const promptPayload=residentPrompt(s,'shop');
  assert.equal(promptPayload.context.farm_state.sprinklers.total,1);
});

test('插件规范校验、沙盒试运行、新机制热装入、NPC自定义按钮与Harness自修复闭环',async ()=>{
  const s=newGame();
  s.day=2; // Next day (day 3) is rainy (3 % 4 === 3)!
  s.coins=10;

  // 1. Reject unsafe prototype keys and out-of-range balance values
  const badProto=JSON.parse('{"spec_version":1,"id":"bad_p","title":"坏","summary":"坏","author_npc":"shop","vars":{"__proto__":1},"modifiers":[{"kind":"seed_price_delta","target":"turnip","value":-1}]}');
  assert.equal(validatePluginSpec(badProto).ok,false);
  const badBalance={
    spec_version:1,id:'op_coins',title:'超标加价',summary:'测试平衡护栏',author_npc:'shop',
    modifiers:[{kind:'sell_price_multiplier',target:'turnip',value:9}],
  };
  assert.equal(validatePluginSpec(badBalance).ok,false);

  // 2. Import a brand-new emergent mechanic plugin via JSON spec:
  //    - Turnip seed -1 coin discount & +50% turnip sell bonus
  //    - Rainy dawn auto-harvest mature turnips into shipping box
  //    - Brand-new NPC menu button on 阿禾: hand in 2 turnips -> get 1 ash fertilizer & track vars.delivered
  const pact={
    spec_version:1,
    id:'shop_turnip_rain_pact',
    title:'阿禾萝卜雨天互助约',
    summary:'买萝卜种立减1文，出货萝卜加价五成，雨天清晨自动代收成熟萝卜入箱，并新增萝卜换灰肥按钮。',
    author_npc:'shop',
    agreement_quote:'行，萝卜种算你便宜一文，下雨天我早起替你收进箱！',
    created_day:2,
    vars:{delivered:0},
    modifiers:[
      {kind:'seed_price_delta',target:'turnip',value:-1,note:'萝卜种子优惠1文'},
      {kind:'sell_price_multiplier',target:'turnip',value:0.5,note:'萝卜出货加价50%'},
    ],
    hooks:[
      {
        id:'rainy_dawn_harvest',
        on:'on_dawn',
        once_per_day:true,
        when:{raining:true,has_mature_crops:true},
        do:[
          {type:'auto_harvest_to_box',crop:'turnip',limit:52},
          {type:'log_note',text:'阿禾冒雨替你把成熟萝卜收进了出货箱'},
        ],
      },
    ],
    actions:[
      {
        id:'trade_turnip_for_ash',
        label:'交2根萝卜换草木灰肥',
        description:'每日一次',
        where:'npc_menu',
        cooldown_days:1,
        when:{has_item:{item:'turnip',count:2}},
        do:[
          {type:'consume_item',item:'turnip',count:2},
          {type:'grant_fertilizer',fertilizer:'ash',count:1},
          {type:'inc_var',key:'delivered',by:2},
        ],
      },
    ],
  };

  const imported=importPluginJson(JSON.stringify(pact),s);
  assert.equal(imported.ok,true);
  assert.equal(s.plugins.length,1);

  // 3. Verify modifier actually changes shop seed price (2 -> 1 coin)!
  const coinsBefore=s.coins;
  assert.match(buySeed(s,'turnip'),/契约价 1 文/);
  assert.equal(coinsBefore-s.coins,1);

  // 4. Verify rainy dawn hook auto-harvests mature turnip straight into shipping box!
  s.plots.push({site:0,item:'turnip',age:1,wet:true,fertilizer:'none',regrowing:false,tended:1});
  const dawnBill=night(s); // transitions day 2 -> day 3 (raining!), turnip reaches age 2 (mature), hook fires!
  assert.equal(s.day,3);
  assert.equal(s.box.turnip,3);
  assert.ok(dawnBill.dawn_plugin_notes.length>0);

  // 5. Verify sell_price_multiplier (+50% on 3 turnips * 2 coins = 6 -> +3 plugin_bonus)
  const previewBill=dispatch(s);
  assert.equal(previewBill.plugin_bonus,3);
  assert.equal(previewBill.coins,9);

  // 6. Verify brand-new NPC custom action button mounted on 阿禾, updates vars & cooldown
  const npcActs=listNpcPluginActions(s,'shop');
  assert.equal(npcActs.length,1);
  s.bag.turnip=2;
  const ashBefore=s.fertilizers.ash;
  const actRes=runPluginAction(s,'shop_turnip_rain_pact','trade_turnip_for_ash');
  assert.equal(actRes.ok,true);
  assert.equal(s.bag.turnip,0);
  assert.equal(s.fertilizers.ash,ashBefore+1);
  assert.equal(s.plugins[0].vars.delivered,2);
  // Cooldown prevents repeating on same day
  assert.equal(runPluginAction(s,'shop_turnip_rain_pact','trade_turnip_for_ash').ok,false);

  // 7. Verify save/restore & AI perception layer include live plugin state
  const restored=readSave(JSON.stringify(s));
  assert.equal(restored.plugins.length,1);
  assert.equal(restored.plugins[0].vars.delivered,2);
  assert.equal(pluginPerception(restored).active[0].title,'阿禾萝卜雨天互助约');
  assert.equal(residentPrompt(restored,'shop').context.active_plugins.active.length,1);

  // Pause disables modifiers cleanly
  togglePlugin(restored,'shop_turnip_rain_pact');
  assert.equal(dispatch(restored).plugin_bonus,0);

  // 8. Verify LLM Harness automatic self-repair loop (attempt 1 invalid -> diagnostics fed back -> attempt 2 valid!)
  s.talk.fisher=[{player:'周叔，咱们立个规矩：每逢晴天你送我一把马兰头，好吗？',reply:'好呀，晴天早晨我顺手给你捎一把。',day:3,minute:500}];
  let calls=0;
  let sawDiagnostics=false;
  const mockModels={
    async ask(_role:string,_prompt:string,ctx:Record<string,unknown>){
      calls++;
      if(calls===1){
        return {
          status:'plugin',
          plugin:{
            spec_version:1,id:'fisher_herb',title:'晴天赠菜',summary:'晴天送马兰头',author_npc:'fisher',
            modifiers:[{kind:'sell_price_multiplier',target:'herb',value:5}], // invalid > 0.5!
          },
        };
      }
      sawDiagnostics=Array.isArray(ctx.compiler_diagnostics)&&ctx.compiler_diagnostics.length>0;
      return {
        status:'plugin',
        plugin:{
          spec_version:1,id:'fisher_herb',title:'晴天赠马兰头',summary:'晴天清晨周叔赠一把马兰头',author_npc:'fisher',
          hooks:[{id:'sunny_herb',on:'on_dawn',once_per_day:true,when:{raining:false},do:[{type:'grant_item',item:'herb',count:1}]}],
        },
      };
    },
  } as unknown as Models;

  const harnessRes=await compileDialogueToPlugin(mockModels,s,'fisher');
  assert.equal(harnessRes.status,'ready');
  assert.equal(calls,2);
  assert.equal(sawDiagnostics,true);
  if(harnessRes.status==='ready'){
    assert.equal(harnessRes.plugin.id,'fisher_herb');
    assert.equal(harnessRes.attempts,2);
  }
});
