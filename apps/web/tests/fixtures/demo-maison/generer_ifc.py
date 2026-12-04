"""Écrit les 6 IFC de la maison de démonstration, chacun dans un système de coordonnées différent.

Usage : python generer_ifc.py <dossier>   (nécessite pyproj)
Les GUID sont tirés d'un générateur à graine fixe : relancer le script redonne les mêmes fichiers.
"""
import math, random, sys, os
import pyproj
from maison import P, l93, H0

OUT=sys.argv[1]; os.makedirs(OUT,exist_ok=True)
B64='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'
_rng=random.Random(2154)
def guid():
    n=_rng.getrandbits(128); s=''
    for _ in range(22): s=B64[n&63]+s; n>>=6
    return B64[_rng.getrandbits(2)]+s[1:]
# crs, label, offset of the file origin in building frame (m), grid turn, unit
C={'01-terrain-lambert93':(2154,'EPSG:2154',(0,0,0),25,1),'02-murs-sud-nord-cc49':(3949,'RGF93 / CC49',(-40,15,-2),0,1),'03-murs-est-ouest-utm31n':(32631,'WGS 84 / UTM zone 31N',(120,60,10),-40,1),
   '04-etage-lambert93-pivote-mm':(2154,'Lambert-93',(-75,-30,-7),70,.001),'05-toiture-cc50':(3950,'EPSG:3950',(5,-200,0),130,1),'06-menuiseries-coordonnees-absolues':(2154,'EPSG:2154',None,0,1)}
for name,items in P.items():
    code,label,off,turn,u=C[name]; tr=pyproj.Transformer.from_crs(2154,code,always_xy=True)
    grid=lambda p:(lambda e:(*tr.transform(e[0],e[1]),e[2]))(l93(p))
    a=math.radians(turn); org=(0,0,0) if off is None else grid(off); ca,sa=math.cos(a),math.sin(a)
    def loc(p):
        e,n,h=grid(p); de,dn=e-org[0],n-org[1]; return ((de*ca+dn*sa)/u,(-de*sa+dn*ca)/u,(h-org[2])/u)
    L=[]; 
    def add(s): L.append(s); return f'#{len(L)}'
    f=lambda v:(lambda s:s+'.' if '.' not in s and 'E' not in s else s)(repr(float(v)).upper())
    pt=lambda p:add(f"IFCCARTESIANPOINT(({','.join(map(f,p))}))")
    esc=lambda s:''.join(c if ord(c)<128 else '\\X2\\%04X\\X0\\'%ord(c) for c in s).replace("'","''")
    length=add(f"IFCSIUNIT(*,.LENGTHUNIT.,{'.MILLI.' if u!=1 else '$'},.METRE.)"); metre=length if u==1 else add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)")
    units=add(f"IFCUNITASSIGNMENT(({length}))"); ax0=add(f"IFCAXIS2PLACEMENT3D({pt((0,0,0))},$,$)")
    ctx=add(f"IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,{ax0},$)"); body=add(f"IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,{ctx},$,.MODEL_VIEW.,$)")
    proj=add(f"IFCPROJECT('{guid()}',$,'{name}',$,$,$,$,({ctx}),{units})")
    crs=add(f"IFCPROJECTEDCRS('{label}',$,$,$,$,$,{metre})")
    add(f"IFCMAPCONVERSION({ctx},{crs},{f(org[0])},{f(org[1])},{f(org[2])},{f(ca)},{f(sa)},{f(u)})")
    lp=lambda rel,p:add(f"IFCLOCALPLACEMENT({rel},{add(f'IFCAXIS2PLACEMENT3D({pt(p)},$,$)')})")
    sp=lp('$',(0,0,0)); site=add(f"IFCSITE('{guid()}',$,'Site',$,$,{sp},$,$,$,$,$,$,$,$)"); bp=lp(sp,(0,0,0)); bld=add(f"IFCBUILDING('{guid()}',$,'Maison',$,$,{bp},$,$,$,$,$,$)")
    up=name[:2] in('04','05'); z=(3.25 if name[:2]=='04' else 6.0 if up else 0.0); ez=(H0+z-org[2])/u
    stp=lp(bp,(0,0,0)); st=add(f"IFCBUILDINGSTOREY('{guid()}',$,'{esc({'04':'Étage','05':'Toiture'}.get(name[:2],'Rez-de-chaussée'))}',$,$,{stp},$,$,.ELEMENT.,{f(ez)})")
    for x,y in((proj,site),(site,bld),(bld,st)): add(f"IFCRELAGGREGATES('{guid()}',$,$,$,{x},({y}))")
    prods=[]
    for cls,n,(V,T),col,tra in items:
        Q=[loc(p) for p in V]; b=Q[0]; pl=lp(stp,b)
        cl=add("IFCCARTESIANPOINTLIST3D(("+','.join('('+','.join(f(round(q[i]-b[i],9)) for i in range(3))+')' for q in Q)+"))")
        fs=add(f"IFCTRIANGULATEDFACESET({cl},$,.T.,("+','.join(f'({i+1},{j+1},{k+1})' for i,j,k in T)+"),$)")
        rgb=add(f"IFCCOLOURRGB($,{','.join(map(f,col))})"); sh=add(f"IFCSURFACESTYLESHADING({rgb},{f(tra)})"); ss=add(f"IFCSURFACESTYLE($,.BOTH.,({sh}))"); add(f"IFCSTYLEDITEM({fs},({ss}),$)")
        rep=add(f"IFCSHAPEREPRESENTATION({body},'Body','Tessellation',({fs}))"); pd=add(f"IFCPRODUCTDEFINITIONSHAPE($,$,({rep}))")
        tail={'IfcWindow':',$,$,$,$,$','IfcDoor':',$,$,$,$,$'}.get(cls,',$')
        prods.append(add(f"{cls.upper()}('{guid()}',$,'{esc(n)}',$,$,{pl},{pd},${tail})"))
    add(f"IFCRELCONTAINEDINSPATIALSTRUCTURE('{guid()}',$,$,$,({','.join(prods)}),{st})")
    head=f"ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition[ReferenceView]'),'2;1');\nFILE_NAME('{name}.ifc','2026-11-24T12:00:00',(''),(''),'demo','demo','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n"
    open(f'{OUT}/{name}.ifc','w').write(head+''.join(f'#{i+1}={s};\n' for i,s in enumerate(L))+'ENDSEC;\nEND-ISO-10303-21;\n')
    print(name,label,'E=%.3f N=%.3f H=%.1f'%org,'rot',turn,len(items),'objets')
