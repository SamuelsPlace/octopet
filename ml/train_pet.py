import numpy as np, json, onnx, onnxruntime as ort
from onnx import helper as h, numpy_helper as nh
rng=np.random.default_rng(1)
# внешность: размер, яркость, движение, внезапность, округлость, текстовость
def world(n):
    look=rng.random((n,6)); s,b,m,u,r,t=look.T
    noise=lambda: rng.normal(0,.2,n)
    food=np.clip(.6*r+.4*b-.5*t+noise(),0,1); pain=np.clip(.9*u+.3*b-.6+noise(),0,1)
    light=np.clip(1-s+noise(),0,1); safe=np.clip(s-.5*m+noise(),0,1)
    a=rng.integers(0,6,n)  # потрогать лизнуть толкнуть утащить спрятаться отойти
    Y=np.zeros((n,4))
    Y[:,0]=food*np.choose(a,[0,1,0,0,0,0])+.4*food*light*(a==3)
    Y[:,1]=pain*np.choose(a,[.7,1,.5,.9,.3,0])
    Y[:,2]=np.choose(a,[.1+.5*m,0*m,.6*light+.2*m,.4*light,0*m,0*m])
    Y[:,3]=safe*(a==4)
    return np.hstack([look,np.eye(6)[a]]),Y
W=[rng.normal(0,.3,(12,24)),np.zeros(24),rng.normal(0,.2,(24,4)),np.zeros(4)]
M=[0*w for w in W];V=[0*w for w in W]
X,Y=world(1500)   # намеренно мало: инстинкты, а не всезнание
for step in range(1,701):
    i=rng.integers(0,len(X),64); x,y=X[i],Y[i]
    hid=np.tanh(x@W[0]+W[1]); e=(hid@W[2]+W[3]-y)/len(x)
    d=(e@W[2].T)*(1-hid**2)
    for k,g in enumerate([x.T@d,d.sum(0),hid.T@e,e.sum(0)]):
        M[k]=.9*M[k]+.1*g;V[k]=.999*V[k]+.001*g*g
        W[k]-=.01*(M[k]/(1-.9**step))/(np.sqrt(V[k]/(1-.999**step))+1e-8)
tx,ty=world(5000)
pred=np.tanh(tx@W[0]+W[1])@W[2]+W[3]
print("ошибка",np.abs(pred-ty).mean(),"без мозга",np.abs(Y.mean(0)-ty).mean())
W32=[w.astype(np.float32) for w in W]
g=h.make_graph([h.make_node("Gemm",["x","w1","b1"],["a"]),h.make_node("Tanh",["a"],["t"]),h.make_node("Gemm",["t","w2","b2"],["y"])],
 "pet",[h.make_tensor_value_info("x",1,["n",12])],[h.make_tensor_value_info("y",1,["n",4])],
 [nh.from_array(w,n) for w,n in zip(W32,["w1","b1","w2","b2"])])
m=h.make_model(g,opset_imports=[h.make_opsetid("",17)]);m.ir_version=9;onnx.checker.check_model(m);onnx.save(m,"pet_brain.onnx")
out=ort.InferenceSession("pet_brain.onnx").run(None,{"x":tx.astype(np.float32)})[0]
print("onnx расхождение",np.abs(out-pred).max())
json.dump([np.round(w,4).tolist() for w in W],open("w.json","w"))
