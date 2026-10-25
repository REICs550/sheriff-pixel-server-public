import base64,json,os
d=os.path.dirname(os.path.abspath(__file__));A=os.path.join(d,'assets')
data={}
for f in sorted(os.listdir(A)):
    n,ext=os.path.splitext(f);mime={'.wav':'audio/wav','.jpg':'image/jpeg'}[ext]
    data[n]='data:%s;base64,'%mime+base64.b64encode(open(os.path.join(A,f),'rb').read()).decode()
html=open(os.path.join(d,'index.html')).read();js=open(os.path.join(d,'rewards-client.js')).read()+'\n'+open(os.path.join(d,'game.js')).read()
html=html.replace('<script src="rewards-client.js"></script>\n','').replace('<!--ASSETS--><script src="game.js"></script>','<script>window.ASSET_DATA='+json.dumps(data)+';</script>\n<script>\n'+js+'\n</script>')
open(os.path.join(d,'sheriff_pixel_rewards_single.html'),'w').write(html);print(len(html))
