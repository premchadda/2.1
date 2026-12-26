#!/usr/bin/env python3
"""Local-only synthetic learner production bundle benchmark; no real user/API.
Run one server/browser in a single shell; browser DNS restricted to loopback.
Cold fresh context / warm same-context normal navigation (HTTP cache, SW blocked).
PWA offline test is separate (SW enabled), fixture responses no-store.
"""
import argparse, datetime, gzip, json, mimetypes, pathlib, re, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlsplit
from functools import lru_cache
from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ROUTES = [
 ("Home","/",False), ("Login","/login",False), ("Signup","/signup",False), ("Dashboard","/dashboard",True),
 ("PracticeLab","/practice",True), ("TestInterface","/fixture-series/tests/10",True), ("TestResult","/fixture-series/tests/10/result",True),
 ("LearningHub","/dashboard/ai-planner",True),("Analysis","/analysis",True),("TestDetails","/test-series/fixture-series",False),
 ("Bookmarks","/bookmarks",True),("LiveTestInterface","/live-tests/42",True),("PYPTest","/pyp/10/test",True),
 ("LiveTestReview","/live-tests/42/review",True),("Profile","/profile",True),("StudyMaterialChapter","/study/fixture-subject/chapter-one",False),
 ("TestSeries","/test-series",False),("StudyMaterialDetail","/study/fixture-subject",False),("Community","/community",False),
 ("PypsLanding","/pyps",False),("ExamInfoNew","/exam/ssc-cgl",False),("Settings","/settings",True),
 ("VideoDetail","/videos/7",False),("Leaderboard","/leaderboard",False),("Pass","/pass",False),
 ("TestInstructions","/fixture-series/tests/10/instructions",True),("StudyMaterial","/study",False),("Exams","/exams",False),
 ("Videos","/videos",False),("CurrentAffairs","/current-affairs",False),("AttemptedTests","/attempted-tests",True),
 ("Blog","/blog",False),("Search","/search?q=fixture",False),("NotFound","/fixture-missing",False),("Offline","/offline",False)
]
DEEP_FIXTURES=False
USER={"id":55,"_id":55,"name":"Fixture Learner","email":"learner@example.invalid","role":"student","isVerified":True,"emailVerified":True,"isProUser":False}
QUESTIONS=[{"id":100+i,"_id":100+i,"questionId":100+i,"attemptQuestionId":f"live:501:{i}","questionText":f"Fixture question {i+1}: select a number","text":f"Fixture question {i+1}: select a number","type":"mcq","questionType":"mcq","section":"General" if i%2==0 else "Reasoning","subject":"Maths","sectionPath":f"Paper / Part {i%2} / Leaf {i%8}","options":["Alpha","Beta","Gamma","Delta"],"optionIds":[f"q{i}:a",f"q{i}:b",f"q{i}:c",f"q{i}:d"],"userAnswer":i%4 if i%3 else None,"correctAnswer":0,"correctOption":0,"marks":2,"negativeMarks":0.5,"timeTaken":9+i%5} for i in range(30)]
TEST={"id":10,"_id":10,"slug":"fixture-test","title":"Fixture mock test","name":"Fixture mock test","duration":60,"totalQuestions":30,"questionCount":30,"totalMarks":60,"isFree":True,"type":"Free","testSeriesId":3,"seriesSlug":"fixture-series","sections":["General","Reasoning"],"questions":QUESTIONS}
SERIES={"id":3,"_id":3,"slug":"fixture-series","title":"Fixture test series","name":"Fixture test series","examId":"ssc-cgl","totalTests":1,"tests":[TEST],"isFree":True}
EXAM={"id":1,"_id":1,"examId":"ssc-cgl","slug":"ssc-cgl","title":"Fixture SSC CGL","name":"Fixture SSC CGL","categoryId":"ssc","category":"ssc","description":"Synthetic benchmark exam."}
CATEGORY={"id":"ssc","slug":"ssc","label":"SSC","name":"SSC","exams":[EXAM]}
SUBJECT={"id":"fixture-subject","slug":"fixture-subject","title":"Fixture Study Subject","name":"Fixture Study Subject","chapters":[{"id":"chapter-one","slug":"chapter-one","title":"Fixture chapter","name":"Fixture chapter","topics":[{"id":"topic-one","title":"Fixture algebra","description":"Synthetic notes"}],"pdfs":[{"id":5,"title":"Fixture locked notes","isLocked":True}],"videos":[{"id":7,"title":"Fixture locked video","isLocked":True}]}]}
RESULT={"id":10,"testId":10,"testTitle":"Fixture mock test","attemptId":501,"attemptNumber":1,"seriesSlug":"fixture-series","score":24,"maxScore":60,"correct":12,"wrong":8,"unattempted":10,"totalQuestions":30,"totalMarks":60,"accuracy":60,"rank":2,"percentile":92,"totalParticipants":100,"questions":QUESTIONS,"answeringTimeSeconds":320,"timeSpent":325,"sectionTimers":{"General":140,"Reasoning":180}}
LIVE={"id":42,"test_id":10,"title":"Fixture live mock","duration":60,"status":"live","questions":QUESTIONS}
def iso(offset=0): return (datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=offset)).isoformat()
def payload(path,method,auth):
 p=path.lower()
 if p.endswith("/auth/me"): return {**USER,"isProUser":True,"passType":"pro_yearly"} if auth=="pro" else USER if auth else None
 if "auth/refresh" in p: return {"user":USER} if auth else None
 if "public-settings" in p or "/settings/public" in p: return {"maintenanceMode":False,"features":{"analytics":True,"userRegistration":True,"paymentGateway":True},"pages":{"videos":True,"currentAffairs":True,"doubtForum":True}}
 if "csrf" in p: return {"csrfToken":"fixture-token"}
 if "public-stats" in p:return {"activeLearners":24,"mockTests":1,"totalQuestions":30,"totalExams":1}
 if p.endswith("/start") and "live-tests" in p: return {"attemptId":501,"duration":60,"serverTime":iso(),"deadlineAt":iso(3600),"remainingSeconds":3600,"questions":QUESTIONS,"answers":{},"answerVersions":{}}
 if p.endswith("/start"): return {"attemptId":501,"duration":60,"serverTime":iso(),"serverStartTime":iso(),"serverEndTime":iso(3600),"remainingSeconds":3600,"questionsPinned":True,"preloadedQuestions":QUESTIONS,"questions":QUESTIONS,"answers":[],"clientSeq":0}
 if "live-tests" in p and "result" in p:return RESULT
 if re.search(r"/live-tests/42$",p):return LIVE
 if "live-rank" in p: return {"rank":2,"totalParticipants":1}
 if "live-tests" in p:return [LIVE]
 if "/tests/" in p and "/result" in p:return RESULT
 if "questions" in p and ("/tests/" in p or "/test/" in p):return QUESTIONS
 if re.search(r"/tests/10$",p):return TEST
 if "/tests/series/" in p:return [TEST]
 if DEEP_FIXTURES and re.search(r"/series/(fixture-series|3)$",p):return SERIES
 if DEEP_FIXTURES and p.endswith("/series"):return [SERIES]
 if re.search(r"/test-series/(fixture-series|3)$",p):return SERIES
 if "/test-series" in p:return [SERIES]
 if DEEP_FIXTURES and p.endswith("/study/videos/hierarchical"):return [SUBJECT]
 if re.search(r"/study[-a-z]*/fixture-subject$",p):return SUBJECT
 if "study" in p and not ("group" in p or "progress" in p):return [{**SUBJECT,"chapters":1,"topics":1,"videos":1,"pdfs":1}]
 if "exam-categories" in p:return [CATEGORY]
 if re.search(r"/exams?/ssc-cgl$",p):return EXAM
 if "/exams" in p and "year" not in p:return [EXAM]
 if "/exam-seasons" in p or "yearly" in p:return {}
 if DEEP_FIXTURES and "intelligence/leaderboard" in p:return {"entries":[{"id":55,"userId":55,"rank":1,"name":"Fixture Learner","score":24,"percentile":92}],"total":1}
 if "leaderboard" in p:return [{"id":55,"rank":1,"name":"Fixture Learner","score":24,"percentile":92}]
 if "users/profile" in p or p.endswith("/profile"):return USER
 if "users/attempt" in p:return [{"id":501,"attemptId":501,"testId":10,"testTitle":TEST["title"],"score":24,"totalMarks":60,"status":"completed"}]
 if "analytics" in p or "dashboard" in p:return {"totalTests":1,"totalAttempts":1,"averageScore":24,"streak":1,"accuracy":60,"attempts":[],"subjects":[]}
 if "subscription" in p:return {"isProUser":False,"isActive":False}
 if "practice/tree" in p:return []
 if "practice/dashboard" in p:return {"totalQuestions":0,"accuracy":0}
 if "videos/7" in p:return {"id":7,"title":"Fixture video","description":"Synthetic video metadata","requiresPro":True}
 if "/videos" in p:return [{"id":7,"title":"Fixture video","requiresPro":True}]
 if "blogs" in p or "blog" in p:return [{"id":1,"title":"Fixture blog","excerpt":"Synthetic fixture","slug":"fixture-blog"}]
 if "current-affairs" in p:return [{"id":1,"title":"Fixture update","description":"Synthetic current affairs"}]
 if "search" in p:return []
 if "pyp" in p or "previous-year" in p:return [TEST]
 if "health" in p:return {"status":"ok"}
 if method != "GET":return {"success":True,"clientSeq":1}
 return []

def make_handler(dist,delay,events):
 @lru_cache(maxsize=256)
 def asset(file):
  raw=pathlib.Path(file).read_bytes()
  return raw,gzip.compress(raw,compresslevel=6,mtime=0)
 class Handler(BaseHTTPRequestHandler):
  protocol_version="HTTP/1.1"
  def log_message(self,*a):pass
  def do_OPTIONS(self):
   self.send_response(204);self.send_header("Access-Control-Allow-Origin","http://127.0.0.1:4178");self.send_header("Access-Control-Allow-Credentials","true");self.send_header("Access-Control-Allow-Headers","*");self.send_header("Access-Control-Allow-Methods","GET,POST,PUT,PATCH,DELETE,OPTIONS");self.send_header("Content-Length","0");self.end_headers()
  def do_POST(self):self.dispatch()
  def do_GET(self):self.dispatch()
  def do_HEAD(self):self.dispatch()
  def do_PUT(self):self.dispatch()
  def do_PATCH(self):self.dispatch()
  def do_DELETE(self):self.dispatch()
  def dispatch(self):
   path=urlsplit(self.path).path
   n=int(self.headers.get("Content-Length",0)); self.rfile.read(n) if n else None
   start=time.perf_counter()
   if path.startswith("/api/") or path.startswith("/socket.io/"):
    time.sleep(delay)
    if path.startswith("/socket.io/"):
     self.respond(404,b"{}","application/json","no-store");return
    cookie=self.headers.get("Cookie",""); auth="pro" if "fixture-auth=pro" in cookie else "fixture-auth=1" in cookie
    val=payload(path,self.command,auth)
    result={"success":True,"data":val}
    if path.endswith("/auth/me") and not auth: result={"success":True,"data":None}
    if "subscriptions/plans" in path:result["plans"]=[]
    self.respond(200,json.dumps(result).encode(),"application/json","no-store")
    events.append({"path":path,"method":self.command,"start":start,"end":time.perf_counter(),"fixture":True})
    return
   file=(dist/path.lstrip("/")).resolve()
   if not file.is_relative_to(dist):self.respond(403,b"forbidden","text/plain","no-store");return
   if not file.is_file():
    if "." in pathlib.Path(path).name and path!="/index.html":self.respond(404,b"not found","text/plain","no-store");return
    file=dist/"index.html"
   raw,compressed=asset(str(file)); typ=mimetypes.guess_type(file)[0] or "application/octet-stream"
   use_gz=("gzip" in self.headers.get("Accept-Encoding","") and (typ.startswith("text/") or typ in ("application/javascript","application/json","image/svg+xml"))) and len(raw)>500
   policy="public,max-age=31536000,immutable" if "/assets/" in str(file) else "no-cache"
   self.respond(200,compressed if use_gz else raw,typ,policy,"gzip" if use_gz else None)
  def respond(self,status,data,typ,cache,encoding=None):
   self.send_response(status);self.send_header("Content-Type",typ);self.send_header("Cache-Control",cache);self.send_header("Content-Length",str(len(data)));self.send_header("Vary","Accept-Encoding")
   if encoding:self.send_header("Content-Encoding",encoding)
   self.end_headers()
   if self.command!="HEAD":
    try:self.wfile.write(data)
    except (BrokenPipeError,ConnectionResetError):pass
 return Handler

INIT="""(() => {
 window.__bench={lcp:0,cls:0,long:[],canvasClears:0,paint:[]};
 for (const type of ['largest-contentful-paint','layout-shift','longtask','paint']) {
  try {new PerformanceObserver(list=>{for(const e of list.getEntries()){
   if(type==='largest-contentful-paint')window.__bench.lcp=e.startTime;
   if(type==='layout-shift'&&!e.hadRecentInput)window.__bench.cls+=e.value;
   if(type==='longtask')window.__bench.long.push(e.duration);
   if(type==='paint')window.__bench.paint.push([e.name,e.startTime]);
  }}).observe({type,buffered:true})} catch{}
 }
 const orig=CanvasRenderingContext2D.prototype.clearRect;
 CanvasRenderingContext2D.prototype.clearRect=function(...args){window.__bench.canvasClears++;return orig.apply(this,args)};
})()"""
METRICS=r"""() => {
 const resources=performance.getEntriesByType('resource'), nav=performance.getEntriesByType('navigation')[0], b=window.__bench||{};
 const api=resources.filter(r=>r.name.includes('/api/'));
 const js=resources.filter(r=>/\.js(?:\?|$)/.test(r.name));
 const headings=Array.from(document.querySelectorAll('h1,h2,[role=heading]')).map(e=>e.innerText).filter(Boolean).slice(0,6)
 return {lcp:b.lcp||null,cls:b.cls||0,longTaskCount:(b.long||[]).length,longTaskMs:(b.long||[]).reduce((a,c)=>a+c,0),maxLongTaskMs:Math.max(0,...(b.long||[])),fcp:b.paint?.find(p=>p[0]==='first-contentful-paint')?.[1]??null,
  dcl:nav?.domContentLoadedEventEnd??null,load:nav?.loadEventEnd??null,resourceCount:resources.length,transferBytes:resources.reduce((a,r)=>a+r.transferSize,0),jsTransferBytes:js.reduce((a,r)=>a+r.transferSize,0),apiCount:api.length,api:api.map(r=>({path:new URL(r.name).pathname,start:r.startTime,end:r.responseEnd,ms:r.duration})),domNodes:document.querySelectorAll('*').length,headings,text:document.body.innerText.slice(0,350),url:location.pathname,canvasClears:b.canvasClears};
}"""
def context(browser,device,auth,sw):
 viewport={"width":1365,"height":768} if device=="desktop" else {"width":390,"height":844}
 c=browser.new_context(viewport=viewport,device_scale_factor=1 if device=="desktop" else 2,has_touch=device=="mobile",is_mobile=device=="mobile",service_workers=sw)
 c.add_init_script(INIT)
 if auth:
  c.add_cookies([{"name":"fixture-auth","value":"pro" if auth=="pro" else "1","url":"http://127.0.0.1:4178"}])
  c.add_init_script("sessionStorage.setItem('trstprep_has_session','1')")
 return c

def run():
 global DEEP_FIXTURES
 a=argparse.ArgumentParser();a.add_argument("--dist",required=True);a.add_argument("--output",required=True);a.add_argument("--chromium",required=True);a.add_argument("--routes",default="all");a.add_argument("--devices",default="desktop,mobile");a.add_argument("--samples",type=int,default=1);a.add_argument("--delay-ms",type=float,default=35);a.add_argument("--pwa",action="store_true");a.add_argument("--hero",action="store_true");a.add_argument("--deep-fixtures",action="store_true",help="full video/series fixtures and a synthetic Pro leaderboard account");a.add_argument("--exam-flow",action="store_true",help="keyboard and leaf countdown smoke using only local synthetic test");args=a.parse_args();DEEP_FIXTURES=args.deep_fixtures
 dist=pathlib.Path(args.dist).resolve();events=[];server=ThreadingHTTPServer(("127.0.0.1",4178),make_handler(dist,args.delay_ms/1000,events));threading.Thread(target=server.serve_forever,daemon=True).start()
 rows=[];extra={}; out=pathlib.Path(args.output)
 def save():out.write_text(json.dumps({"fixtureDelayMs":args.delay_ms,"deepFixtures":args.deep_fixtures,"dist":str(dist),"samples":args.samples,"rows":rows,"extra":extra},indent=2))
 try:
  with sync_playwright() as p:
   browser=p.chromium.launch(executable_path=args.chromium,headless=True,args=["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--disable-component-update","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1"])
   for label,route,auth in ROUTES:
    if DEEP_FIXTURES and label=="Leaderboard": auth="pro"
    if args.routes!="all" and label not in args.routes.split(","):continue
    for dev in args.devices.split(","):
     for sample in range(args.samples):
      c=context(browser,dev,auth,"block");page=c.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)[:200]));page.on("console",lambda e:errors.append(e.text[:250]) if e.type=="error" else None)
      for state in ("cold","warm"):
       try:
        begin=time.perf_counter(); idx=len(events)
        page.goto("http://127.0.0.1:4178"+route,wait_until="domcontentloaded",timeout=10000)
        try:page.wait_for_load_state("networkidle",timeout=2200)
        except PWTimeout:pass
        # Do not call a loading/protected-route skeleton a loaded route.
        try:page.wait_for_function(r"""() => {
         let t=document.querySelector('main')?.innerText || document.body.innerText;
         return t.length>50 && !/Loading your workspace|Loading chapter\.\.\.|Loading test\.\.\.|Loading your session|Checking session/i.test(t);
        }""",timeout=4000)
        except PWTimeout:pass
        page.wait_for_timeout(200)
        m=page.evaluate(METRICS); m["wallMs"]=1000*(time.perf_counter()-begin);m["serverApiCount"]=len(events)-idx
        m["ready"]=bool(m["headings"] or len(m["text"])>100) and not bool(re.search(r"(Something went wrong|Unexpected Application Error|Failed to load test|Test not found|Subject Not Found|Video not found|Loading your workspace|Loading chapter|Loading test|Loading your session|Checking session)",m["text"],re.I))
        m["errors"]=list(errors);errors.clear()
       except Exception as e:m={"ready":False,"error":str(e)[:260]}
       rows.append({"route":label,"path":route,"device":dev,"state":state,"sample":sample,**m});save()
      print(label,dev,sample,rows[-2].get("ready"),rows[-1].get("ready"),flush=True);c.close()
   if args.hero:
    extra["hero"]=[]
    for dev in args.devices.split(","):
     for reduced in (False,True):
      c=context(browser,dev,False,"block");pg=c.new_page()
      if reduced:pg.emulate_media(reduced_motion="reduce")
      pg.goto("http://127.0.0.1:4178/",wait_until="domcontentloaded");pg.locator("canvas").first.wait_for(timeout=10000);pg.wait_for_timeout(1800)
      def capture():
       return pg.evaluate("""async()=>{let clears=window.__bench.canvasClears;let intervals=[];let start=performance.now();let last=start;await new Promise(res=>{function tick(t){intervals.push(t-last);last=t;if(t-start>=1000)res();else requestAnimationFrame(tick)}requestAnimationFrame(tick)});let rect=document.querySelector('canvas').getBoundingClientRect();return {clears:window.__bench.canvasClears-clears,frames:intervals.length,elapsed:Math.round(performance.now()-start),p95FrameMs:[...intervals].sort((a,b)=>a-b)[Math.ceil(intervals.length*.95)-1],visible:rect.bottom>0&&rect.top<innerHeight,canvasRect:[rect.top,rect.bottom]}}""")
      visible=[capture() for _ in range(3)]
      pg.evaluate("window.scrollTo(0,document.body.scrollHeight)");pg.wait_for_timeout(650);off=[capture() for _ in range(3)]
      pg.evaluate("window.scrollTo(0,0)");pg.wait_for_timeout(350);resume=[capture() for _ in range(3)]
      extra["hero"].append({"device":dev,"reduced":reduced,"visible":visible,"offscreen":off,"resumed":resume,"height":pg.evaluate("document.body.scrollHeight")});save();c.close()
   if args.exam_flow:
    extra["examFlow"]=[]
    for dev in args.devices.split(","):
     c=context(browser,dev,True,"block");pg=c.new_page()
     try:
      pg.goto("http://127.0.0.1:4178/fixture-series/tests/10",wait_until="domcontentloaded")
      pg.get_by_text("Fixture question 1: select a number",exact=True).first.wait_for(timeout=10000)
      startText=pg.locator("body").inner_text()
      beforeClock=re.findall(r"\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b",startText)
      pg.wait_for_timeout(2200)
      afterClock=re.findall(r"\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b",pg.locator("body").inner_text())
      sameQuestion=pg.get_by_text("Fixture question 1: select a number",exact=True).first.is_visible()
      actionStart=time.perf_counter();pg.keyboard.press("2");pg.keyboard.press("ArrowRight")
      pg.get_by_text("Fixture question 2: select a number",exact=True).first.wait_for(timeout=3000)
      navMs=(time.perf_counter()-actionStart)*1000
      pg.keyboard.press("Control+Shift+Enter")
      dialog=pg.get_by_role("dialog",name="Submit Test Summary");dialog.wait_for(timeout=3000)
      pg.keyboard.press("1");pg.keyboard.press("ArrowRight");pg.keyboard.press("c")
      summaryStill=dialog.is_visible()
      pg.keyboard.press("Escape");dialog.wait_for(state="hidden",timeout=3000)
      restored=pg.get_by_text("Fixture question 2: select a number",exact=True).first.is_visible()
      extra["examFlow"].append({"device":dev,"clockBefore":beforeClock,"clockAfter":afterClock,"sameQuestionDuringTicks":sameQuestion,"clockChanged":beforeClock != afterClock,"answerAndNavigateMs":navMs,"summarySurvivedExamKeys":summaryStill,"sameQuestionAfterEscape":restored,"passed":sameQuestion and beforeClock != afterClock and summaryStill and restored})
     except Exception as e:extra["examFlow"].append({"device":dev,"passed":False,"error":str(e)[:300]})
     c.close();save()
   if args.pwa:
    c=context(browser,"desktop",False,"allow");pg=c.new_page();pg.goto("http://127.0.0.1:4178/",wait_until="domcontentloaded")
    try:
     # Prompt-style service workers need a *subsequent* navigation after
     # first activation; register explicitly and open a second page so
     # no UI-driven update prompt or register timing can skew this check.
     pg.evaluate("async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; }")
     registrations=pg.evaluate("async()=> (await navigator.serviceWorker.getRegistrations()).map(r=>({scope:r.scope,state:r.active?.state,script:r.active?.scriptURL}))")
     caches=pg.evaluate("async()=>{let out=[];for(let k of await caches.keys()){let c=await caches.open(k);let keys=await c.keys();out.push({key:k,count:keys.length,apiEntries:keys.filter(r=>new URL(r.url).pathname.startsWith('/api/')).length})}return out}")
     controlled=c.new_page();controlled.goto("http://127.0.0.1:4178/offline",wait_until="domcontentloaded")
     controlled.wait_for_function("navigator.serviceWorker.controller !== null",timeout=10000)
     c.set_offline(True);controlled.reload(wait_until="domcontentloaded");controlled.wait_for_timeout(1600)
     extra["pwa"]={"controller":True,"registrations":registrations,"caches":caches,"offlineUrl":controlled.url,"offlineText":controlled.locator("body").inner_text()[:250]}
    except Exception as e:extra["pwa"]={"error":str(e)[:300],"registrations":locals().get("registrations"),"caches":locals().get("caches")}
    save();c.close()
   browser.close()
 finally:server.shutdown();save()

if __name__=="__main__":run()
