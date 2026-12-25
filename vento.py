import json,math,datetime as D,numpy as np,matplotlib;matplotlib.use('Agg')
import matplotlib.pyplot as plt
from PIL import Image
from nave import C,W,P0,r,t0,at,v
J=json.load(open('punti.json'));Q=J['punti']
Y=np.array([q[0] for q in Q]);X=np.array([q[1] for q in Q]);co=math.cos(math.radians(Y.mean()))
def rbf(z,gx,gy):
 K=lambda a,b,c,d:np.hypot((a-c)*co,b-d)
 n=len(X);A=np.zeros((n+1,n+1));A[:n,:n]=K(X[:,None],Y[:,None],X[None],Y[None]);A[:n,n]=A[n,:n]=1
 s=np.linalg.solve(A,np.append(z,0));return sum(s[i]*K(gx,gy,X[i],Y[i]) for i in range(n))+s[n]
x0,x1,y0,y1=X.min()-.5,X.max()+.5,Y.min()-.8,Y.max()+1
gx,gy=np.meshgrid(np.linspace(x0,x1,90),np.linspace(y0,y1,90))
CO='N NE E SE S SO O NO'.split()
fr=[]
for i in range(5):
 s=np.array([q[2][i][0] for q in Q])*1.94384;a=np.radians([q[2][i][1] for q in Q])
 U=rbf(-s*np.sin(a),gx,gy);V=rbf(-s*np.cos(a),gx,gy);S=np.hypot(U,V)
 fig,ax=plt.subplots(figsize=(8,8.4),dpi=100);ax.set_facecolor('#eef4f8')
 c=ax.contourf(gx,gy,S,levels=np.arange(0,41,4),cmap='YlGnBu',extend='max',alpha=.85)
 ax.streamplot(gx[0],gy[:,0],U/co,V,color='#26323c',density=1.7,linewidth=.4+S/18,arrowsize=1.1)
 for p in C:ax.fill([b for _,b in p],[b for b,_ in p],fc='#efe9da',ec='#8a8468',lw=.8,zorder=5)
 ax.plot([p[1] for p in r],[p[0] for p in r],'--',color='#c0392b',lw=1.4,zorder=6)
 wy,wx=W[i];ax.plot(wx,wy,'o',ms=13,color='#c0392b',mec='white',mew=2,zorder=8)
 u=float(rbf(-s*np.sin(a),wx,wy));w=float(rbf(-s*np.cos(a),wx,wy));k=math.hypot(u,w);fd=math.degrees(math.atan2(-u,-w))%360
 b=at(v*24*(i+1)+15);h=math.degrees(math.atan2((b[1]-wx)*math.cos(math.radians(wy)),b[0]-wy))%360
 q=abs((fd-h+180)%360-180);z=('contrario','al traverso','a favore')[0 if q<60 else 1 if q<120 else 2]
 if k<4:z='debole'
 day=(t0+D.timedelta(days=i+1)).strftime('%d/%m')
 ax.set_title(f"{day}, {J['ora']}   Sulla nave: {k:.0f} nodi da {CO[round(fd/45)%8]}, {z}",fontsize=13,loc='left',weight='bold')
 print(day,round(k),round(fd),'rotta',round(h),z)
 ax.set_xlim(x0,x1);ax.set_ylim(y0,y1);ax.set_aspect(1/co);ax.tick_params(labelsize=8)
 fig.colorbar(c,ax=ax,orientation='horizontal',pad=.05,shrink=.8,aspect=35).set_label('Vento (nodi)')
 fig.text(.02,.012,f"Previsione MET Norway in {len(Q)} punti, interpolata. Mappa schematica, non per la navigazione.",fontsize=8)
 fig.tight_layout(rect=(0,.03,1,1));fig.canvas.draw();fr.append(Image.fromarray(np.asarray(fig.canvas.buffer_rgba())[...,:3].copy()));plt.close(fig)
fr[0].quantize(128).save('vento.gif',save_all=True,append_images=[f.quantize(128) for f in fr[1:]],duration=2500,loop=0)
