import test from "node:test";
import assert from "node:assert/strict";
import {loadCatalog,validateCatalog} from "../../tools/validate-manifests.mjs";
import {buildManifestBundle} from "./manifests.mjs";
import {isDeployedChain} from "../../apps/web/route-availability.js";
const catalog=loadCatalog();
const application={
 name:"Example Protocol",symbol:"EXMP",slug:"example-protocol",
 website:"https://example.org",shortDescription:"A sample test token for cross-chain routing.",
 description:"A sample project with valid fields for testing the XITA onboarding manifest generation process.",
 canonicalChain:"base",canonicalAddress:"0x1234567890123456789012345678901234567890",
 decimals:18,categories:["DeFi"],tags:["Cross-chain"],
 logoUrl:"https://example.org/logo.png",priceSource:"coingecko",coingeckoId:"example-token",contactEmail:"partner@example.org",applicantRole:"founder",confirmed:true
};
test("route bundle matches authoritative main schemas and transits XGR",()=>{
 const b=buildManifestBundle(application,catalog);
 assert.equal(Object.keys(b.files).length,4);
 const base="config/assets/"+b.assetId.slice(2,4)+"/EXMP";
 assert.equal(b.files[base+"/listing.json"],undefined);
 const asset=JSON.parse(b.files[base+"/asset.json"]);
 const routes=JSON.parse(b.files[base+"/routes.json"]);
 assert.equal(asset.canonical.tokenAddress,application.canonicalAddress);
 assert.match(asset.assetId,/^0x[0-9a-f]{64}$/);
 const spokes=Object.keys(catalog.chains).filter(chain=>chain!=="xgrchain"&&isDeployedChain(catalog,chain));
 assert.equal(routes.routes.length,spokes.length*2);
 assert.deepEqual([...new Set(asset.representations.map(r=>r.chain))].sort(),
  Object.keys(catalog.chains).filter(chain=>chain==="xgrchain"||isDeployedChain(catalog,chain)).sort());
 assert.deepEqual([...new Set(routes.routes.filter(r=>r.sourceChain!=="xgrchain").map(r=>r.sourceChain))].sort(),spokes.sort());
 assert.equal(b.summary.routeCount,spokes.length*2);
 assert.ok(routes.routes.every(x=>[x.sourceChain,x.destinationChain].includes("xgrchain")));
 assert.equal(routes.routes.filter(x=>x.sourceChain==="xgrchain").length,spokes.length);
 assert.equal(Object.keys(b.files).some(p=>p.startsWith("deployments/")),false);
 assert.equal(Object.keys(b.files).some(p=>p.includes("mainnet.json")),false);
 const newCat=JSON.parse(b.files["apps/web/catalog.json"]);
 assert.deepEqual(validateCatalog(newCat),[]);
 assert.equal(newCat.assets.EXMP.profile.slug,"example-protocol");
});
test("Join proposals exclude undeployed Polygon and accept BSC as original chain",()=>{
 const selected=buildManifestBundle({...application,canonicalChain:"bsc"},catalog);
 assert.equal(selected.summary.canonicalChain,"bsc");
 assert.ok(selected.summary.chains.includes("bsc"));
 assert.equal(selected.summary.chains.includes("polygon"),false);
 const routes=JSON.parse(Object.entries(selected.files).find(([k])=>k.endsWith("/routes.json"))[1]);
 assert.ok(routes.routes.every(r=>r.sourceChain!=="polygon"&&r.destinationChain!=="polygon"));
 assert.throws(()=>buildManifestBundle({...application,canonicalChain:"polygon"},catalog),/Unknown canonical chain/);
});
test("reject direct bridge and duplicate canonical token",()=>{
 const expected=buildManifestBundle(application,catalog).files;
 for(const targets of [[],["polygon"],["polygon","polygon"],["xgrchain"],["unknown-chain"]]){
  // Clients cannot select fewer, extra or duplicate networks; GitHub inventory
  // alone determines the exact bidirectional proposal graph.
  assert.deepEqual(buildManifestBundle({...application,targets},catalog).files,expected);
 }
 assert.throws(()=>buildManifestBundle({...application,canonicalChain:"unknown"},catalog),/Unknown canonical/);
 assert.throws(()=>buildManifestBundle({...application,canonicalAddress:"0x0000000000000000000000000000000000000000"},catalog),/Original ERC-20/);
 assert.throws(()=>buildManifestBundle({...application,confirmed:false},catalog),/acknowledgement/);
 assert.throws(()=>buildManifestBundle({...application,applicantRole:""},catalog),/relationship/);
 assert.throws(()=>buildManifestBundle({...application,contactEmail:"invalid"},catalog),/email/);
 assert.throws(()=>buildManifestBundle({...application,priceSource:"none"},catalog),/CoinGecko listing/);
});
test("profile URL is generated server-side, not from applicant input",()=>{
 const misleading=buildManifestBundle({...application,slug:"attacker-chosen"},catalog);
 const missing=buildManifestBundle((({slug,...rest})=>rest)(application),catalog);
 assert.deepEqual(misleading.files,missing.files);
 const collision={...catalog,assets:{...catalog.assets,XGR:{...catalog.assets.XGR,profile:{...catalog.assets.XGR.profile,slug:"example-protocol"}}}};
 const next=buildManifestBundle(application,collision);
 assert.equal(JSON.parse(next.files["apps/web/catalog.json"]).assets.EXMP.profile.slug,"example-protocol-exmp");
});
test("reject unsafe public metadata",()=>{
 assert.throws(()=>buildManifestBundle({...application,name:"<script>alert(1)</script>"},catalog),/Invalid project/);
 assert.throws(()=>buildManifestBundle({...application,website:"http://localhost:3000"},catalog),/HTTPS/);
 assert.throws(()=>buildManifestBundle({...application,logoPngBase64:"R0lGODlh"},catalog),/Logo uploads are not accepted/);
});
test("never leak private contact information into generated public files",()=>{
 const b=buildManifestBundle({...application,contact:"private@example.org"},catalog);
 assert.equal(JSON.stringify(b.files).includes("private@example.org"),false);
 assert.equal(JSON.stringify(b.files).includes(application.contactEmail),false);
 assert.equal(b.summary.applicantRole,"founder");
 assert.throws(()=>buildManifestBundle({...application,description:application.description+" contact me at founder@example.org"},catalog),/Personal email/);
});

test("CoinGecko pricing metadata is recorded in generated profile",()=>{
 const b=buildManifestBundle({...application,priceSource:"coingecko",coingeckoId:"ethereum"},catalog);
 const base="config/assets/"+b.assetId.slice(2,4)+"/EXMP";
 const p=JSON.parse(b.files[base+"/metadata.json"]);
 assert.equal(p.market.priceSource,"coingecko");assert.equal(p.market.coingeckoId,"ethereum");
});

test("multiline project descriptions are safe and normalized before publication",()=>{
 const text="Independent Arbitrum application.\r\n\r\nSubmitted by a holder, not the project team.";
 const bundle=buildManifestBundle({...application,description:text},catalog);
 const profile=JSON.parse(bundle.files[Object.keys(bundle.files).find(x=>x.endsWith("/metadata.json"))]);
 assert.equal(profile.description,"Independent Arbitrum application.\n\nSubmitted by a holder, not the project team.");
 for(const invalid of ["First line is valid but includes a <script> tag.", "An otherwise valid description\u0000 containing a NUL.", "An otherwise valid description\t containing a tab."]){
  assert.throws(()=>buildManifestBundle({...application,description:invalid},catalog),/descriptions/);
 }
});

test("Join proposal preserves catalog order and every existing asset unchanged",()=>{
 const bundle=buildManifestBundle(application,catalog);
 const generated=JSON.parse(bundle.files["apps/web/catalog.json"]);
 assert.deepEqual(Object.keys(generated),
  ["schemaVersion","chains","assets","infrastructure","publication"]);
 const {EXMP,...existingAssets}=generated.assets;
 assert.deepEqual(existingAssets,catalog.assets);
 assert.deepEqual(generated.chains,catalog.chains);
 assert.deepEqual(generated.infrastructure,catalog.infrastructure);
 assert.deepEqual(generated.publication,catalog.publication);
 assert.equal(EXMP.profile.slug,"example-protocol");
});

test("uploaded logo is rejected even when an HTTPS URL is provided",()=>{
 assert.throws(()=>buildManifestBundle({...application,logoPngBase64:"a"},catalog),/Logo uploads are not accepted/);
 const bundle=buildManifestBundle(application,catalog);
 assert.equal(bundle.logo,undefined);
 assert.equal(JSON.stringify(bundle.files).includes("pictures/tokens/"),false);
});


test("public Join proposals never claim project maintenance from a self-reported role",()=>{
 for(const applicantRole of ["founder","core-team","authorized-representative","holder","community","other"]){
  const b=buildManifestBundle({...application,applicantRole},catalog);
  const profile=JSON.parse(b.files[Object.keys(b.files).find(p=>p.endsWith("/metadata.json"))]);
  assert.deepEqual(profile.verification,{status:"independently-reviewed",proof:null});
  assert.deepEqual(JSON.parse(b.files["apps/web/catalog.json"]).assets.EXMP.profile.verification,profile.verification);
 }
});
