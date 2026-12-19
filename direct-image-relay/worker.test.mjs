import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

const alternate="https://studio.example.test";
const origin="https://app.example.test";
const control="https://app.example.test/api/internal/direct-image";
const provider="https://private-upstream.example.test/v1";
const mockPng=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/1sAAAAASUVORK5CYII=","base64");
const gifBlock = [0x2c,0,0,0,0,1,0,1,0,0,2,2,0x4c,1,0];
const gifHeader = [71,73,70,56,57,97,1,0,1,0,0x80,0,0,0,0,0,255,255,255];
const makeGif = count => Buffer.from([...gifHeader,...Array.from({length:count},()=>gifBlock).flat(),0x3b]);
const id="12a34567-8901-4321-9000-123456789abc",token="Y".repeat(43);

function streams(bytes, span=7) {
  let index=0;
  return new ReadableStream({
    pull(controller) {
      if(index>=bytes.length) controller.close();
      else { controller.enqueue(new Uint8Array(bytes.subarray(index,index+span))); index+=span; }
    }
  });
}

async function run(payload,format="png",opts={}) {
 const saved=globalThis.fetch,callbacks=[];
 const job={generationType:opts.edit?"IMAGE_TO_IMAGE":"TEXT_TO_IMAGE",count:opts.count??2,model:"gpt-image-2.6-sunburst",prompt:"A blue square",size:"1024x1024",quality:"max",outputFormat:format,upstream:{baseUrl:provider,apiKey:"reserved-secret"},sourceImages:opts.edit?[{url:(opts.referenceOrigin??origin)+"/media/images/test-token",mimeType:"image/png"}]:[]};
 let upstreamHit=0,completed;
 globalThis.fetch=async (input,init={})=>{
   const url=String(input);
   if(url===control) {
     assert.equal(init.headers.Authorization,"Bearer secret-for-test");
     const request=JSON.parse(init.body);
     if(request.action==="claim") return Response.json({data:job});
     callbacks.push(request.delivered);
     return Response.json({data:true});
   }
   if(url===provider+"/images/generations" || url===provider+"/images/edits") {
     upstreamHit++;
     assert.equal(init.headers.get("Authorization"),"Bearer reserved-secret");
     if(opts.edit) {
       const text = await new Response(init.body).text();
       assert.match(text,/name="image\[\]"/);
       assert.match(text,/name="n"\r\n\r\n1/);
     } else assert.equal(JSON.parse(init.body).n, job.count);
     return new Response(streams(Buffer.from(JSON.stringify(payload))));
   }
   if(url===origin+"/media/images/test-token") return new Response(streams(mockPng));
   if(url==="https://files.example.test/never-visible.png") return new Response(streams(mockPng));
   throw new Error("Unexpected network call");
 };
 try{
  const response=await worker.fetch(new Request("https://edge.example.test/download",{method:"POST",headers:{Origin:opts.origin??origin},body:JSON.stringify({id,token})}),{SITE_ORIGIN:origin,SITE_ALTERNATE_ORIGIN:alternate,CONTROL_URL:control,DIRECT_RELAY_SECRET:"secret-for-test"},{waitUntil(p){completed=p;}});
  const bytes=Buffer.from(await response.arrayBuffer());
  await completed;
  assert.ok(!bytes.includes("private-upstream"));
  assert.ok(!bytes.includes("reserved-secret"));
  assert.ok(!bytes.includes("never-visible"));
  const frames=[];
  for(let i=0;i<bytes.length;){
    const n=bytes.readUInt32BE(i+1);
    frames.push({type:bytes[i],data:bytes.subarray(i+5,i+5+n)});
    i+=5+n;
  }
  return {status:response.status,allowOrigin:response.headers.get("Access-Control-Allow-Origin"),frames,callbacks,upstreamHit};
 } finally {globalThis.fetch=saved;}
}

test("streams base64 and URL results without exposing their origin",async()=>{
 const r=await run({data:[{b64_json:mockPng.toString("base64")},{url:"https://files.example.test/never-visible.png"}]});
 assert.equal(r.status,200);
 assert.equal(r.upstreamHit,1);
 assert.deepEqual(r.callbacks,[2]);
 assert.equal(r.frames.filter(f=>f.type===3).length,2);
 assert.deepEqual(Buffer.concat(r.frames.filter(f=>f.type===2).map(f=>f.data)),Buffer.concat([mockPng,mockPng]));
});
test("accepts animated GIF and rejects a single-frame GIF",async()=>{
 const good=await run({data:[{b64_json:makeGif(2).toString("base64")}]},"gif",{count:1});
 assert.deepEqual(good.callbacks,[1]);
 const bad=await run({data:[{b64_json:makeGif(1).toString("base64")}]},"gif",{count:1});
 assert.deepEqual(bad.callbacks,[0]);
 assert.equal(bad.frames.filter(f=>f.type===3).length,0);
});
test("image editing uses reference bytes from the authorized site",async()=>{
 const r=await run({data:[{b64_json:mockPng.toString("base64")}]},"png",{edit:true,count:1});
 assert.deepEqual(r.callbacks,[1]);
});
test("alternate site can edit using the primary site's canonical reference",async()=>{
 const r=await run({data:[{b64_json:mockPng.toString("base64")}]},"png",{edit:true,count:1,origin:alternate});
 assert.equal(r.status,200);
 assert.equal(r.allowOrigin,alternate);
 assert.deepEqual(r.callbacks,[1]);
});
test("alternate site cannot choose another reference host",async()=>{
 const r=await run({data:[{b64_json:mockPng.toString("base64")}]},"png",{edit:true,count:1,origin:alternate,referenceOrigin:"https://other.example.test"});
 assert.deepEqual(r.callbacks,[0]);
});
test("a truncated second result is not billed or marked complete",async()=>{
 const r=await run({data:[mockPng,mockPng.subarray(0,-4)].map(bytes=>({b64_json:bytes.toString("base64")}))});
 assert.deepEqual(r.callbacks,[1]);
 assert.equal(r.frames.filter(f=>f.type===3).length,1);
 assert.deepEqual([...r.frames.at(-1).data],[1]);
});
test("JPEG and WebP must have a complete trailer or RIFF length", async()=>{
 const jpeg=Buffer.from([0xff,0xd8,0xff,0xe0,0,10,74,70,73,70,0,1,1,0,0xff,0xd9]);
 const webp=Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA","base64");
 for (const [format,bytes] of [["jpeg",jpeg],["webp",webp]]) {
   const result=await run({data:[bytes,bytes.subarray(0,-1)].map(image=>({b64_json:image.toString("base64")}))},format);
   assert.deepEqual(result.callbacks,[1],format);
   assert.equal(result.frames.filter(f=>f.type===3).length,1);
 }
});
test("rejects a foreign browser origin before claiming a ticket",async()=>{
 const r=await run({data:[]},"png",{origin:"https://unrelated.example.test"});
 assert.equal(r.status,403);
 assert.equal(r.upstreamHit,0);
 assert.deepEqual(r.callbacks,[]);
});