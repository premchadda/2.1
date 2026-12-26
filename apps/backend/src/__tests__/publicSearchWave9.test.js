import { jest } from "@jest/globals";
import express from "express";
const query = jest.fn();
jest.unstable_mockModule("../infrastructure/database/postgres-helpers.js",()=>({pool:{query},dbHelpers:{toCamel:r=>r}}));
jest.unstable_mockModule("../middleware/auth.middleware.js",()=>({optionalAuth:(_req,_res,next)=>next()}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js",()=>({responseCache:()=> (_req,_res,next)=>next()}));
jest.unstable_mockModule("../services/EntitlementService.js",()=>({EntitlementService:{isPro:()=>false}}));
jest.unstable_mockModule("../modules/tests/test.helpers.js",()=>({toPublicTestDTO:r=>r}));
jest.unstable_mockModule("../infrastructure/logger/logger.js",()=>({default:{warn:jest.fn(),error:jest.fn()}}));
const {default:search}=await import("../api/routes/search-public.js");
let server,base;
beforeAll(async()=>{const app=express();app.use("/search",search); server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});base="http://127.0.0.1:"+server.address().port;});
afterAll(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
beforeEach(()=>query.mockReset());
it("rejects repeated or malformed query before SQL",async()=>{
  for(const path of ["?q=x&q=y","?q=valid&type=wrong","?q="+ "x".repeat(257)])expect((await fetch(base+"/search"+path)).status).toBe(400);
  expect(query).not.toHaveBeenCalled();
});
it("returns stable shape, filters deleted/orphaned series and redacts paid material",async()=>{
  query.mockImplementation(async sql=>({rows:sql.includes("FROM study_materials")?[{id:3,isPro:true,url:"private",filePath:"file",metadata:{secret:true}}]:[]}));
  const r=await fetch(base+"/search?q=algebra&type=all");
  expect(r.status).toBe(200);
  expect(query).toHaveBeenCalledTimes(4);
  const series=query.mock.calls.find(([sql])=>sql.includes("FROM test_series"))[0];
  expect(series).toContain("COALESCE(is_deleted, false) = false");
  expect(series).toContain("COALESCE(_orphaned, false) = false");
  const body=await r.json();expect(body.data.studyMaterials[0]).toMatchObject({url:null,filePath:null,metadata:null,isLocked:true,requiresPro:true});
  expect(body.data.total).toBe(1);
});
