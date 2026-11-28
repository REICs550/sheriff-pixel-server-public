import base64,json,os,sys
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','scripts')); from strip_debug import strip  # published builds drop debug hooks (SHERIFF_DEBUG=1 keeps them)
# usage: build_single.py [client.js] [out.html]   (default: rewards-client.js -> sheriff_pixel_rewards_single.html)
d=os.path.dirname(os.path.abspath(__file__));A=os.path.join(d,'assets')
client=sys.argv[1] if len(sys.argv)>1 else 'rewards-client.js'
out=sys.argv[2] if len(sys.argv)>2 else 'sheriff_pixel_rewards_single.html'
data={}
for f in sorted(os.listdir(A)):
    n,ext=os.path.splitext(f)
    if "'%s'"%n not in open(os.path.join(d,'game.js')).read(): continue  # skip assets the game never loads
    if ext=='.jpg' and os.path.exists(os.path.join(A,n+'.png')): continue  # prefer lossless png
    mime={'.wav':'audio/wav','.jpg':'image/jpeg','.png':'image/png'}[ext]
    data[n]='data:%s;base64,'%mime+base64.b64encode(open(os.path.join(A,f),'rb').read()).decode()
html=open(os.path.join(d,'index.html')).read();js=open(os.path.join(d,client)).read()+'\n'+strip(open(os.path.join(d,'game.js')).read())
if os.path.basename(client)=='dapp-client.js':  # shared picker-state helpers (unit-tested in test/tier-ui.test.js)
    js=open(os.path.join(d,'tier-ui.js')).read()+'\n'+js
html=html.replace('<script src="rewards-client.js"></script>\n','').replace('<!--ASSETS--><script src="game.js"></script>','<script>window.ASSET_DATA='+json.dumps(data)+';</script>\n<script>\n'+js+'\n</script>')
open(os.path.join(d,out),'w').write(html);print(out,len(html))
