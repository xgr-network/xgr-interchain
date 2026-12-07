// PR-time review of newly ADDED XITA token manifests against live CoinGecko.
// Existing accepted assets may be extended with approved spoke representations.
// No GitHub token, contact email or private application files are needed.
import {execFileSync} from "node:child_process";
import {readFileSync,existsSync} from "node:fs";
import {resolve,dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {verifyCoinGecko} from "../services/onboarding/coingecko-identity.mjs";
import {loadCatalog} from "./validate-manifests.mjs";
import {creatorSettings} from "../apps/web/creator-token-config.js";
import {verifyCreatorAcrossRPCs,loadReviewedCreatorFactory,CREATOR_VERIFY_RPC_URLS} from "../services/onboarding/creator-chain-proof.mjs";
const root=resolve(fileURLToPath(new URL("../",import.meta.url)));
const EMAIL=/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
export function proposedJoinFiles(changes){
 const folders=new Set();
 for(const line of changes.split("\n")){
  const path=line.trim();
  const match=/^config\/assets\/[0-9a-f]{2}\/[A-Z][A-Z0-9]{1,11}\/asset\.json$/.exec(path);
  if(match)folders.add(dirname(path));
 }
 return [...folders];
}
export async function validateJoinChanges(paths,{read=(p)=>JSON.parse(readFileSync(join(root,p),"utf8")),check=verifyCoinGecko,checkCreator=async(opts)=>verifyCreatorAcrossRPCs({...opts,urls:CREATOR_VERIFY_RPC_URLS}),catalog=loadCatalog()}={}){
 const candidates=proposedJoinFiles(paths);
 const verified=[];
 for(const folder of candidates){
  const asset=read(folder+"/asset.json"),profile=read(folder+"/metadata.json"),routes=read(folder+"/routes.json");
  if(asset?.kind!=="asset-config"||profile?.kind!=="xeta-token-profile"||
    routes?.kind!=="asset-routes"||asset.symbol!==profile.asset||asset.symbol!==routes.asset)
    throw Error("Inconsistent XITA onboarding manifests: "+folder);
  if(!asset.canonical?.chain||!asset.canonical?.tokenAddress)
    throw Error("Missing original-chain contract: "+folder);
  const creator=asset.canonical.chain==="xgrchain";
  if(creator ? (asset.creation?.kind!=="xgrchain-creator-v1"||profile.market?.priceSource!=="none"||
    profile.market.coingeckoId!==null||!/^0x[0-9a-f]{64}$/i.test(asset.creation?.transactionHash||"")) :
    (profile.market?.priceSource!=="coingecko"))
    throw Error("CoinGecko or verified XGR Creator provenance required: "+folder);
  for(const [path,data] of [["asset.json",asset],["metadata.json",profile],["routes.json",routes]]){
    if(EMAIL.test(JSON.stringify(data))||/contactEmail|privateEmail|applicantEmail/.test(JSON.stringify(data)))
      throw Error("Applicant email or contact identifiers must not be in public manifests: "+folder+"/"+path);
  }
  let proof;
  if(creator){
   const pinned=loadReviewedCreatorFactory();
   if(asset.creation.factory?.toLowerCase()!==pinned.address.toLowerCase()||
      asset.creation.transactionHash?.toLowerCase()!==profile.verification?.proof?.toLowerCase())

    throw Error("Unreviewed creator factory or proof identity");
   const settings=creatorSettings({
    tokenType:asset.creation.tokenType,decimals:asset.decimals,
    permit:asset.creation.permit,initialSupply:
     String(BigInt(profile.supply.total)/(10n**BigInt(asset.decimals))),
    ownerAddress:asset.creation.ownerAddress,
    maxSupply:String(BigInt(profile.supply.max)/(10n**BigInt(asset.decimals))),
    minterAddress:asset.creation.minterAddress
   });
   if(settings.initialSupplyBaseUnits!==profile.supply.total||
      settings.maxSupplyBaseUnits!==profile.supply.max)
    throw Error("Creator supply not exactly representable in declared decimals");
   proof=await checkCreator({factory:pinned,txHash:asset.creation.transactionHash,
    input:{name:asset.name,symbol:asset.symbol,...settings}});
   if(proof.tokenAddress?.toLowerCase()!==asset.canonical.tokenAddress?.toLowerCase()||
      proof.operator?.toLowerCase()!==asset.creation.operator?.toLowerCase()||
      proof.blockNumber!==asset.creation.blockNumber||
      proof.tokenCodeHash?.toLowerCase()!==asset.creation.tokenRuntimeCodeHash?.toLowerCase()||
      proof.initialSupplyBaseUnits!==profile.supply.total||
      proof.maxSupplyBaseUnits!==profile.supply.max||
      proof.decimals!==asset.decimals||
      proof.tokenType!==settings.tokenTypeId||
      proof.permit!==settings.permit||
      String(proof.minterAddress||"").toLowerCase()!==settings.minterAddress)
    throw Error("XGR creator receipt differs from public Join manifest");
  }else{
   if(profile.verification?.status!=="independently-reviewed"||profile.verification?.proof!==null)
    throw Error("Public Join profile must not assert unproved project maintenance");
   proof=await check({coingeckoId:profile.market.coingeckoId,
    canonicalChain:asset.canonical.chain,canonicalAddress:asset.canonical.tokenAddress,
    symbol:asset.symbol,decimals:asset.decimals},{catalog,requirePrimaryPlatform:true});
  }
  verified.push({symbol:asset.symbol,proof});
 }
 return verified;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const idx=process.argv.indexOf("--base");
 const base=idx>=0?process.argv[idx+1]:"";
 if(!/^[0-9a-f]{40}$/.test(base||"")){console.error("Pass --base <40-hex SHA>");process.exit(2);}
 try{
  const changed=execFileSync("git",["diff","--name-only","--diff-filter=A",base+"...HEAD","--","config/assets"],{cwd:root,encoding:"utf8"});
  const results=await validateJoinChanges(changed);
  console.log("CoinGecko-verified new token manifests: "+results.length);
 }catch(e){console.error("XITA Join PR validation failed: "+e.message);process.exitCode=1;}
}
