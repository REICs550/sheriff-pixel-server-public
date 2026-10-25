# Build play-rewards.html (hosted TESTNET tester) from the single-file rewards build with the API URL baked in.
import sys,os
d=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..');api=sys.argv[1];out=sys.argv[2]
h=open(os.path.join(d,'game','sheriff_pixel_rewards_single.html')).read()
inj=('<div id="tnote" style="position:fixed;top:0;left:0;right:0;z-index:20;background:#7d1f30;color:#ffe29a;'
 'font:bold 12px Courier New,monospace;text-align:center;padding:3px;pointer-events:none">'
 'TESTNET \u2013 test DOGE has no value \u00b7 DogeOS Chikyu testnet \u00b7 rewards txs on '
 '<span>blockscout.testnet.dogeos.com</span></div>\n'
 '<script>window.REWARDS_API=%r;window.REWARDS_API_JSON="rewards-api.json";</script>\n')%api
h=h.replace('<title>Sheriff Pixel: Sunset Showdown \u2014 Pixel Gulch</title>','<title>Sheriff Pixel \u2014 TESTNET rewards tester</title>',1)
i=h.index('<script');h=h[:i]+inj+h[i:]
open(out,'w').write(h);print(out,len(h))
