# Build play-dapp.html (hosted TESTNET pay-to-play page) from the single-file dApp build.
import sys,os,json
d=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..');api=sys.argv[1];out=sys.argv[2]
arc=json.load(open(os.path.join(d,'contracts','build','arcade-deployment.json')))['address']
h=open(os.path.join(d,'game','sheriff_pixel_dapp_single.html')).read()
inj='<script>window.REWARDS_API=%s;window.REWARDS_API_JSON="rewards-api.json";window.ARCADE_ADDRESS=%s;</script>\n'%(json.dumps(api),json.dumps(arc))
h=h.replace('<title>Sheriff Pixel: Sunset Showdown \u2014 Pixel Gulch</title>','<title>Sheriff Pixel \u2014 TESTNET pay-to-play (DogeOS)</title>',1)
i=h.index('<script');h=h[:i]+inj+h[i:]
open(out,'w').write(h);print(out,len(h))
