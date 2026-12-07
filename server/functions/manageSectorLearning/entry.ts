import {contentHash} from '../../shared/website-workflow.ts';
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { asList } from '../../shared/guardrails.ts';
import { SECTOR_KEYS, sectorTemplate } from '../../shared/persona.ts';
import { scanConversations, clientTopics, aggregateTopics } from '../../shared/learning.ts';
import { guidanceStage, behaviourUpdatesAvailable, RETIRED_MESSAGE } from '../../shared/guidance-retirement.ts';

// Aggregation thresholds: one client's wording can never become a sector insight.
const MIN_CLIENTS = 1;
const SCAN_CONCURRENCY = 12;

const SCHEMA = {
  type: 'object',
  properties: {
    insights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          guidance: { type: 'string' },
        },
        required: ['title', 'summary', 'guidance'],
      },
    },
  },
  required: ['insights'],
};

// Only aggregated topic names reach the model: no transcripts, identities or client facts.
function sectorPrompt(label, topics, clientCount) {
  return `You write reusable improvements for website assistants that serve ${label} businesses.

You are given only aggregated, anonymised topic counts from ${clientCount} separate participating businesses. No transcripts, client names, matters, figures or business-specific facts are provided, and you must not invent or request any.
Write at most three general improvements that describe how an assistant in this sector should handle the enquiry journey better: what to ask, how to qualify, what to offer next, how to avoid dead ends.
Each improvement must be guidance about behaviour only. It must never state a fact, price, service, policy or entitlement, must never refer to any individual business, and must be usable by any business in the sector without change.
Write each guidance as a direct instruction to the assistant using "you", under 400 characters, in plain English.
Return JSON only with the array "insights". Each insight has: title (under 70 characters), summary (one sentence describing the aggregated pattern), guidance (the instruction).

AGGREGATED TOPICS (JSON): ${JSON.stringify(topics)}`;
}

export default async function(req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if(!user) return Response.json({error:'Sign in.'},{status:401});
    if(user.role !== 'admin') return Response.json({error:'Super admin access required.'},{status:403});
    const body = await req.json();
    const service = base44.asServiceRole;
    const now = new Date().toISOString();

    // Spec v3.1 MIG-01: published sector guidance is added to every opted-in business without adoption, so no new
    // sector guidance is generated or published once retirement starts. Retiring and deleting still work.
    const stage = await guidanceStage(service);
    if(!behaviourUpdatesAvailable(stage) && ['generate','publish'].includes(body.action)) return Response.json({error:RETIRED_MESSAGE,retired:true,stage},{status:410});
    if(body.action === 'list') {
      const counts = await Promise.all(SECTOR_KEYS.map(key=>service.entities.Workspace.count({sector:key,sector_learning_opt_in:true,customer_state:{$nin:['deleted','archived','suspended']}})));
      const participation = Object.fromEntries(SECTOR_KEYS.map((key,index)=>[key,counts[index]||0]));
      const items = asList(await service.entities.SectorInsight.list('-created_date',60));
      return Response.json({items,participation,sectors:SECTOR_KEYS.map(key=>({key,label:sectorTemplate(key)?.label||key,participating:participation[key]||0}))});
    }

    if(body.action === 'generate') return generateSectorDrafts (service,String(body.sector||'').trim(),user.email,now);

    const insight = await service.entities.SectorInsight.get(String(body.insightId || '')).catch(()=>null);
    if(!insight) return Response.json({error:'Sector improvement not found.'},{status:404});
    if(body.action === 'publish') {
      if(insight.status !== 'draft') return Response.json({error:'Only a draft can be published.'},{status:400});
      const changes = {status:'published',published_at:now,published_by:user.email};
      await service.entities.SectorInsight.update(insight.id,changes);
      return Response.json({ok:true,item:{...insight,...changes}});
    }
    if(body.action === 'retire') {
      const changes = {status:'retired',retired_at:now,retired_by:user.email};
      await service.entities.SectorInsight.update(insight.id,changes);
      return Response.json({ok:true,item:{...insight,...changes}});
    }
    if(body.action === 'delete') {
      if(insight.status !== 'draft') return Response.json({error:'Retire a published improvement instead of deleting it.'},{status:400});
      await service.entities.SectorInsight.delete(insight.id);
      return Response.json({ok:true});
    }
    return Response.json({error:'Unknown action.'},{status:400});
  } catch { return Response.json({error:'Sector learning could not be processed. Please try again.'},{status:500}); }
}
export async function generateSectorDrafts(service,sector,actor,now=new Date().toISOString()) {
      if(!SECTOR_KEYS.includes(sector)) return Response.json({error:'Choose a supported sector.'},{status:400});
      const clients=[];
      for(let offset=0;;offset+=100){
       const batch=asList(await service.entities.Workspace.filter({sector,sector_learning_opt_in:true,customer_state:{$nin:['deleted','archived','suspended']}},'id',100,offset));
       clients.push(...batch);
       if(batch.length<100)break;
      }
      if(clients.length < MIN_CLIENTS) return Response.json({error:'Sector learning needs at least one participating client with this sector selected. Currently '+clients.length+'.'},{status:400});
      const scans=[];
      for(let index=0;index<clients.length;index+=SCAN_CONCURRENCY){
       scans.push(...await Promise.allSettled(clients.slice(index,index+SCAN_CONCURRENCY).map(client=>scanConversations(service,client.id,{maxMessages:400}))));
      }
      const topicsPerClient = scans.filter(result=>result.status==='fulfilled').map(result=>clientTopics(result.value));
      const aggregated = aggregateTopics(topicsPerClient,MIN_CLIENTS);
      if(!aggregated.length) return Response.json({error:'No topic is shared by enough different clients yet. Try again once more conversations have taken place.'},{status:400});
      const signalHash=await contentHash(JSON.stringify(aggregated));
      const existing=asList(await service.entities.SectorInsight.filter({sector,signals_hash:signalHash},'-created_date',1));
      if(existing.length)return Response.json({items:[],unchanged:true});
      const label = sectorTemplate(sector)?.label || sector;
      const response = await service.integrations.Core.InvokeLLM({
        add_context_from_internet: false,
        prompt: sectorPrompt(label, aggregated, topicsPerClient.length),
        response_json_schema: SCHEMA,
      });
      let parsed = response;
      if(typeof response === 'string') { try { parsed = JSON.parse(response); } catch { parsed = null; } }
      const drafts = asList(parsed?.insights).slice(0,3).map(item=>({
        title: String(item?.title || '').replace(/\s+/g,' ').trim().slice(0,90),
        summary: String(item?.summary || '').replace(/\s+/g,' ').trim().slice(0,400),
        guidance: String(item?.guidance || '').replace(/\s+/g,' ').trim().slice(0,600),
      })).filter(item=>item.title && item.guidance);
      if(!drafts.length) return Response.json({error:'No sector improvement could be drafted. Try again later.'},{status:400});
      const items = await service.entities.SectorInsight.bulkCreate(drafts.map(item=>({
        sector,
        signals_hash:signalHash,
        title: item.title,
        summary: item.summary,
        guidance: item.guidance,
        topics: aggregated.map(topic=>topic.term),
        contributing_clients: topicsPerClient.length,
        supporting_signals: aggregated.reduce((total,topic)=>total+topic.clients,0),
        status: 'draft',
        generated_at: now,
        generated_by: actor,
      })));
      return Response.json({items});
}
