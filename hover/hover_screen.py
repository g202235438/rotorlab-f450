"""Static axial-inflow blade-element screening of F450 binary STL files in mm.
Run with Python 3 and pass the directory containing F450_01/02/05*.stl.
"""
import argparse
import bisect
import csv
import math
import struct
from pathlib import Path

def sections(path, count):
    # Integrate the lifting span of the nominal 127 mm radius, skipping the hub.
    width = (127 - 17) / count
    radii = [17 + (i + 0.5) * width for i in range(count)]
    graphs = [{} for _ in radii]
    mesh = path.read_bytes()
    assert len(mesh) == 84 + 50 * struct.unpack_from('<I', mesh, 80)[0]
    for tri in struct.iter_unpack('<12fH', mesh[84:]):
        points = [tri[i:i+3] for i in (3, 6, 9)]
        rs = [math.hypot(x,y) for x,y,z in points]
        for j in range(bisect.bisect_right(radii,min(rs)), bisect.bisect_right(radii,max(rs))):
            cuts = []
            for k in range(3):
                h = (k+1) % 3
                if (rs[k] < radii[j]) == (rs[h] < radii[j]):
                    continue
                t = (radii[j]-rs[k]) / (rs[h]-rs[k])
                cuts.append(tuple(round(a+t*(b-a),5) for a,b in zip(points[k],points[h])))
            if len(cuts) == 2:
                a,b = cuts
                graphs[j].setdefault(a,set()).add(b)
                graphs[j].setdefault(b,set()).add(a)
    result = []
    for r,graph in zip(radii,graphs):
        profiles = []
        while graph:
            stack = [next(iter(graph))]
            group = []
            while stack:
                p = stack.pop()
                if p in graph:
                    stack.extend(graph.pop(p))
                    group.append(p)
            origin = math.atan2(group[0][1],group[0][0])
            unwrapped = [(r*math.remainder(math.atan2(y,x)-origin,2*math.pi),z) for x,y,z in group]
            lo,hi = min(unwrapped),max(unwrapped)
            span,rise = hi[0]-lo[0],hi[1]-lo[1]
            if span > 0.1:
                profiles.append((math.hypot(span,rise)/1000,math.atan2(rise,span)))
        result.append((r/1000,width/1000,profiles))
    return result

def predict(stations, lift_factor):
    rho = 1.20
    omega = 4300 * math.tau / 60
    thrust = torque = 0
    for r,dr,profiles in stations:
        u = omega*r
        def loads(v):
            phi = math.atan2(v,u)
            dynamic = 0.5*rho*(u*u+v*v)
            normal = tangential = 0
            for chord,beta in profiles:
                cl = lift_factor * max(-1.1,min(1.1,5.5*(beta-phi+math.radians(2))))
                cd = 0.025 + 0.03*cl*cl
                normal += dynamic*chord*(cl*math.cos(phi)-cd*math.sin(phi))
                tangential += dynamic*chord*(cl*math.sin(phi)+cd*math.cos(phi))
            return normal,tangential
        low,high = -u,u
        for _ in range(48):
            v = (low+high)/2
            if loads(v)[0] > 4*math.pi*rho*r*v*abs(v):
                low = v
            else:
                high = v
        normal,tangential = loads(v)
        thrust += normal*dr
        torque += r*tangential*dr
    return thrust,torque

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    parser.add_argument('--mass',type=float,default=1.4,help='installed vehicle mass in kg')
    parser.add_argument('--stations',type=int,default=64)
    args = parser.parse_args()
    for model in ('01','02','05'):
        path, = args.directory.glob(f'F450_{model}_*.stl')
        stations = sections(path,args.stations)
        middle = stations[len(stations)//2]
        print(model,'midspan chord mm / signed pitch deg:',[(round(c*1000,1),round(math.degrees(b),1)) for c,b in middle[2]])
        for factor in (1,.70):
            thrust,torque = predict(stations,factor)
            print(f'  lift factor {factor}: T4300={thrust:.4f} N Q4300={torque:.4f} Nm')
            if thrust > 0:
                ratio = args.mass*9.80665/(4*thrust)
                rpm = 4300*math.sqrt(ratio)
                q = torque*ratio
                print(f'  hover {rpm:.0f} RPM, {q:.4f} Nm, {q*rpm*math.tau/60:.1f} shaft watts per motor')
