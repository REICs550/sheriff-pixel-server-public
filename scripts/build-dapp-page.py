# DogeOS X sign-in: set env DOGEOS_CLIENT_ID (public, from console.dogeos.com) and ship dogeos-connect.js/.css next to the page.
# Build play-dapp.html (hosted pay-to-play page) from the single-file dApp build.
# Network profile: NETWORK=testnet (default) | mainnet. Mainnet builds refuse until src/network.js placeholders are filled (MAINNET.md).
import sys,os,json,subprocess
d=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..');api=sys.argv[1];out=sys.argv[2]
# Load the selected profile (honors NETWORK and the same env overlays as the reward server).
net=json.loads(subprocess.check_output(['node','-e','const n=require("./src/network"); const net=n.loadNetwork(); if(net.id==="mainnet") n.assertNetworkReady(net,{requireWalletFile:false}); process.stdout.write(JSON.stringify({net, page:n.forPage(net)}));'], cwd=d))
page, prof=net['page'], net['net']
dep=os.path.join(d,'contracts','build','arcade-deployment.json')
arc=page.get('arcadeAddress') or (json.load(open(dep))['address'] if os.path.exists(dep) else '')
cid=page.get('dogeosClientId') or os.environ.get('DOGEOS_CLIENT_ID','')
h=open(os.path.join(d,'game','sheriff_pixel_dapp_single.html')).read()
# Reward-server URL sources: the rewards-api branch via raw.githubusercontent.com (tunnel changes don't rebuild Pages) + same-origin fallback
srcs=[os.environ.get('REWARDS_API_RAW','https://raw.githubusercontent.com/REICs550/sheriff-pixel/rewards-api/rewards-api.json'),'rewards-api.json']
inj='<script>window.REWARDS_API=%s;window.REWARDS_API_JSON="rewards-api.json";window.REWARDS_API_SOURCES=%s;window.ARCADE_ADDRESS=%s;window.DOGEOS_CLIENT_ID=%s;window.SHERIFF_NETWORK=%s;</script>\n'%(json.dumps(api),json.dumps(srcs),json.dumps(arc),json.dumps(cid),json.dumps(page,separators=(',',':')))
title_from='<title>Sheriff Pixel: Sunset Showdown \u2014 Pixel Gulch</title>'
if prof.get('isTestnet', True):
    h=h.replace(title_from,'<title>Sheriff Pixel \u2014 TESTNET pay-to-play (DogeOS)</title>',1)
else:
    h=h.replace(title_from,'<title>Sheriff Pixel \u2014 pay-to-play (DogeOS Mainnet)</title>',1)
lib=open(os.path.join(d,'node_modules','ethers','dist','ethers.umd.min.js')).read()+'\n'+open(os.path.join(d,'src','owner-proof.js')).read()
assert '</script' not in lib.lower()
inj+='<script>'+lib+'</script>\n'  # ethers (verifyMessage) + wallet re-verification helper
h=h.replace('<meta charset="utf-8">','<meta charset="utf-8"><link rel="icon" type="image/png" href="icon-192.png">',1)  # no favicon.ico 404 in the console
i=h.index('<script');h=h[:i]+inj+h[i:]
open(out,'w').write(h);print(out,len(h),'network='+prof['id'])
